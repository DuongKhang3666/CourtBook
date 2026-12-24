// Hosted databases (Neon) accept only TLS. The app gives the pg driver its own socket, and after
// the TLS handshake the driver reads and writes through a second socket wrapped around it, so
// both "TLS works" and "a lost TLS connection is still a 503" have to be proven.
import { Controller, Get, type INestApplication } from '@nestjs/common';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, connect, type AddressInfo, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { App } from 'supertest/types';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { Public } from '../../src/modules/auth/auth.decorators';
import { createTestApp, testClient } from '../helpers/app';

// Keep in sync with docker-compose.yml
const POSTGRES_IMAGE = 'postgres:19-alpine';
// The server runs with the certificate that the test copies in. Nothing is downloaded at run time.
const START = `
  chown postgres /tmp/server.key /tmp/server.crt && chmod 600 /tmp/server.key &&
  echo 'hostssl all all all scram-sha-256' > /tmp/pg_hba.conf &&
  echo 'local all all trust' >> /tmp/pg_hba.conf &&
  exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/tmp/server.crt \
    -c ssl_key_file=/tmp/server.key -c hba_file=/tmp/pg_hba.conf
`;

/** One element of DER, the binary format of certificates: tag, length, content. */
function der(tag: number, ...content: Buffer[]) {
  const body = Buffer.concat(content);
  const size = body.length;
  const length = size < 128 ? [size] : size < 256 ? [0x81, size] : [0x82, size >> 8, size & 0xff];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
}
const sequence = (...content: Buffer[]) => der(0x30, ...content);
const objectId = (hex: string) => der(0x06, Buffer.from(hex, 'hex'));
const yes = der(0x01, Buffer.from([0xff]));

/**
 * A self-signed certificate for "localhost" with a fresh key, so that no private key is kept in
 * the repository. Written out here because Node cannot create certificates, and neither the
 * database image nor every developer machine has `openssl`.
 */
function selfSignedCertificate() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const algorithm = sequence(objectId('2a8648ce3d040302')); // ECDSA with SHA-256
  const name = sequence(
    der(0x31, sequence(objectId('550403'), der(0x0c, Buffer.from('localhost')))), // common name
  );
  // YYMMDDHHMMSSZ
  const time = (date: Date) =>
    der(
      0x17,
      Buffer.from(
        date
          .toISOString()
          .replace(/[-:T]|\.\d+/g, '')
          .slice(2),
      ),
    );
  const day = 24 * 60 * 60 * 1000;
  const extension = (id: string, ...value: Buffer[]) =>
    sequence(objectId(id), der(0x04, sequence(...value)));

  const body = sequence(
    der(0xa0, der(0x02, Buffer.from([2]))), // version 3
    der(0x02, Buffer.from([1])), // serial number
    algorithm,
    name, // issuer: itself
    sequence(time(new Date(Date.now() - day)), time(new Date(Date.now() + day))),
    name, // subject
    publicKey.export({ type: 'spki', format: 'der' }),
    der(
      0xa3,
      sequence(
        extension('551d11', der(0x82, Buffer.from('localhost'))), // the host name it is valid for
        extension('551d13', yes), // may sign certificates, here only itself
      ),
    ),
  );
  const signature = der(0x03, Buffer.from([0]), sign('sha256', body, privateKey));
  const base64 = sequence(body, algorithm, signature).toString('base64');

  return {
    certificate: `-----BEGIN CERTIFICATE-----\n${base64.match(/.{1,64}/g)!.join('\n')}\n-----END CERTIFICATE-----\n`,
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

/** Sits between the app and the database, so that the test can break the connections. */
function startProxy(host: string, port: number) {
  const clients = new Set<Socket>();
  const state = { silent: false };
  const server: Server = createServer((client) => {
    const upstream = connect(port, host);
    clients.add(client);
    // While silent, bytes are dropped and nothing is closed, like a network that stopped working
    client.on('data', (data) => !state.silent && upstream.write(data));
    upstream.on('data', (data) => !state.silent && client.write(data));
    upstream.on('close', () => client.destroy());
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    client.on('close', () => {
      clients.delete(client);
      upstream.destroy();
    });
  });
  return new Promise<{ port: number; clients: Set<Socket>; server: Server; state: typeof state }>(
    (resolve) => {
      server.listen(0, '127.0.0.1', () =>
        resolve({ port: (server.address() as AddressInfo).port, clients, server, state }),
      );
    },
  );
}

@Controller('slow')
@Public()
class SlowController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('raw')
  async raw() {
    await this.prisma.$executeRaw`SELECT pg_sleep(3)`;
  }

  @Get('transaction')
  async transaction() {
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_sleep(3)`;
    });
  }
}

describe('a database that accepts only TLS', () => {
  let container: StartedTestContainer;
  let proxy: Awaited<ReturnType<typeof startProxy>>;
  let app: INestApplication<App>;
  let directory: string;

  beforeAll(async () => {
    const { certificate, key } = selfSignedCertificate();
    container = await new GenericContainer(POSTGRES_IMAGE)
      .withEnvironment({ POSTGRES_PASSWORD: 'tls-test-only' })
      .withCopyContentToContainer([
        { content: certificate, target: '/tmp/server.crt' },
        { content: key, target: '/tmp/server.key' },
      ])
      .withEntrypoint(['sh', '-c', START])
      .withExposedPorts(5432)
      .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
      .start();
    directory = mkdtempSync(join(tmpdir(), 'courtbook-tls-'));
    const rootCert = join(directory, 'root.crt');
    writeFileSync(rootCert, certificate);

    proxy = await startProxy(container.getHost(), container.getMappedPort(5432));
    const url = new URL(`postgresql://postgres:tls-test-only@localhost:${proxy.port}/postgres`);
    url.searchParams.set('sslmode', 'verify-full');
    url.searchParams.set('sslrootcert', rootCert);
    app = await createTestApp(url.toString(), { controllers: [SlowController] });
  }, 120_000); // as long as the other suites wait for their database on a busy machine

  afterAll(async () => {
    await app?.close();
    proxy?.server.close();
    await container?.stop();
    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  const health = () => testClient(app).get('/api/v1/health');

  /** Waits until the database runs this many of the slow queries. */
  async function slowQueries(expected: 0 | 1) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const { output } = await container.exec([
        ...['psql', '-U', 'postgres', '-tAc'],
        "select count(*) from pg_stat_activity where state = 'active' and query like 'SELECT pg_sleep%'",
      ]);
      if (Number(output.trim()) === expected) return;
      await new Promise((done) => setTimeout(done, 100));
    }
    throw new Error(`The database never ran ${expected} slow queries`);
  }

  /** Sends a slow request and returns once its query is running, however slow the machine is. */
  async function startSlowRequest(query: string) {
    await health().expect(200);
    await slowQueries(0); // one from an earlier test may still be running
    const response = testClient(app)
      .get(`/api/v1/slow/${query}`)
      .then((answer) => answer);
    await slowQueries(1);
    return { response };
  }

  /** Lets the app notice sockets that were just closed: a timer alone may fire before that. */
  const settle = async () => {
    await new Promise((done) => setTimeout(done, 200));
    await new Promise((done) => setImmediate(done));
  };

  it('is used over TLS, with sessions in UTC', async () => {
    await health().expect(200);

    const rows = await app.get(PrismaService).$queryRaw`
      SELECT ssl, current_setting('TimeZone') AS zone FROM pg_stat_ssl WHERE pid = pg_backend_pid()`;

    expect(rows).toEqual([{ ssl: true, zone: 'UTC' }]);
  });

  const breaks: [string, (socket: Socket) => void][] = [
    ['reset', (socket) => socket.resetAndDestroy()],
    ['closed', (socket) => socket.destroy()],
  ];
  const queries = ['raw', 'transaction'];

  describe.each(breaks)('when the connection is %s', (_name, breakSocket) => {
    it.each(queries)('answers 503 to the %s query that was running', async (query) => {
      const pending = await startSlowRequest(query);
      proxy.clients.forEach(breakSocket);

      expect((await pending.response).status).toBe(503);
      // The pool replaces the lost connection by itself
      await health().expect(200);
    });

    it('serves the next request after losing an idle connection', async () => {
      await health().expect(200);
      proxy.clients.forEach(breakSocket);
      await settle();

      await health().expect(200);
    });
  });

  it.each(queries)(
    'gives up on a %s query when the database goes silent, then recovers',
    async (query) => {
      const pending = await startSlowRequest(query);
      proxy.state.silent = true;

      expect((await pending.response).status).toBe(503);
      proxy.state.silent = false;
      // More requests than the pool has connections: none of them may be left broken
      for (let request = 0; request < 15; request++) await health().expect(200);
    },
    60_000,
  );

  it('answers 503 when the database cannot be reached any more', async () => {
    proxy.server.close();
    proxy.clients.forEach((socket) => socket.destroy());
    await settle();

    const response = await health().expect(503);

    expect(response.body).toMatchObject({ code: 'DATABASE_UNAVAILABLE' });
  });
});
