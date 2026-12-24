// Hosted databases (Neon) accept only TLS. The app gives the pg driver its own socket, and after
// the TLS handshake the driver reads and writes through a second socket wrapped around it, so
// both "TLS works" and "a lost TLS connection is still a 503" have to be proven.
import { Controller, Get, type INestApplication } from '@nestjs/common';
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
// A certificate made at start-up, so no private key has to be kept in the repository
const START = `
  apk add --no-cache openssl >/dev/null &&
  openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=localhost \
    -addext subjectAltName=DNS:localhost -keyout /tmp/server.key -out /tmp/server.crt 2>/dev/null &&
  chown postgres /tmp/server.key /tmp/server.crt &&
  echo 'hostssl all all all scram-sha-256' > /tmp/pg_hba.conf &&
  echo 'local all all trust' >> /tmp/pg_hba.conf &&
  exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/tmp/server.crt \
    -c ssl_key_file=/tmp/server.key -c hba_file=/tmp/pg_hba.conf
`;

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
    container = await new GenericContainer(POSTGRES_IMAGE)
      .withEnvironment({ POSTGRES_PASSWORD: 'tls-test-only' })
      .withEntrypoint(['sh', '-c', START])
      .withExposedPorts(5432)
      .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
      .start();
    const certificate = await container.exec(['cat', '/tmp/server.crt']);
    directory = mkdtempSync(join(tmpdir(), 'courtbook-tls-'));
    const rootCert = join(directory, 'root.crt');
    writeFileSync(rootCert, certificate.output);

    proxy = await startProxy(container.getHost(), container.getMappedPort(5432));
    const url = new URL(`postgresql://postgres:tls-test-only@localhost:${proxy.port}/postgres`);
    url.searchParams.set('sslmode', 'verify-full');
    url.searchParams.set('sslrootcert', rootCert);
    app = await createTestApp(url.toString(), { controllers: [SlowController] });
  });

  afterAll(async () => {
    await app?.close();
    proxy?.server.close();
    await container?.stop();
    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  const health = () => testClient(app).get('/api/v1/health');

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
      await health().expect(200);
      const pending = testClient(app)
        .get(`/api/v1/slow/${query}`)
        .then((response) => response);
      await new Promise((done) => setTimeout(done, 700));
      proxy.clients.forEach(breakSocket);

      const response = await pending;

      expect(response.status).toBe(503);
      // The pool replaces the lost connection by itself
      await health().expect(200);
    });

    it('serves the next request after losing an idle connection', async () => {
      await health().expect(200);
      proxy.clients.forEach(breakSocket);
      await new Promise((done) => setTimeout(done, 200));

      await health().expect(200);
    });
  });

  it.each(queries)(
    'gives up on a %s query when the database goes silent, then recovers',
    async (query) => {
      await health().expect(200);
      const pending = testClient(app)
        .get(`/api/v1/slow/${query}`)
        .then((response) => response);
      await new Promise((done) => setTimeout(done, 700));
      proxy.state.silent = true;

      const response = await pending;

      expect(response.status).toBe(503);
      proxy.state.silent = false;
      // More requests than the pool has connections: none of them may be left broken
      for (let request = 0; request < 15; request++) await health().expect(200);
    },
    60_000,
  );

  it('answers 503 when the database cannot be reached any more', async () => {
    proxy.server.close();
    proxy.clients.forEach((socket) => socket.destroy());
    await new Promise((done) => setTimeout(done, 200));

    const response = await health().expect(503);

    expect(response.body).toMatchObject({ code: 'DATABASE_UNAVAILABLE' });
  });
});
