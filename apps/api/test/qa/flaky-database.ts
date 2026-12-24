import { type AddressInfo, connect, createServer, type Socket } from 'node:net';

type Fault =
  /** Connections are refused or closed, like a database that restarts. */
  | 'gone'
  /** Nothing gets through and nothing is closed, like a network that went silent. */
  | 'silent'
  /** The next COMMIT is carried out, but the connection breaks before anybody hears about it. */
  | 'commit without an answer';

/** Stands between the app and PostgreSQL, so that a test can break the connection at will. */
export async function flakyDatabase(databaseUrl: string) {
  const target = new URL(databaseUrl);
  let fault: Fault | undefined;
  const sockets = new Set<Socket>();

  const server = createServer((client) => {
    if (fault === 'gone') return void client.destroy();
    const database = connect(Number(target.port), target.hostname);
    let isDeaf = false;
    for (const [from, to] of [
      [client, database],
      [database, client],
    ] as const) {
      sockets.add(from);
      from.on('data', (data) => {
        if (fault === 'silent' || isDeaf) return;
        to.write(data);
        if (from === client && fault === 'commit without an answer' && data.includes('COMMIT')) {
          fault = undefined;
          isDeaf = true;
          // Long enough for PostgreSQL to finish it
          setTimeout(() => client.destroy(), 300);
        }
      });
      from.on('error', () => undefined);
      from.on('close', () => {
        sockets.delete(from);
        to.destroy();
      });
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const url = new URL(databaseUrl);
  url.hostname = '127.0.0.1';
  url.port = String((server.address() as AddressInfo).port);

  const dropConnections = () => sockets.forEach((socket) => socket.destroy());
  return {
    url: url.toString(),
    break(kind: Fault) {
      fault = kind;
      if (kind === 'gone') dropConnections();
    },
    /** Old connections stay broken, as in reality. New ones work. */
    repair() {
      const wasSilent = fault === 'silent';
      fault = undefined;
      if (wasSilent) dropConnections();
    },
    async close() {
      dropConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
