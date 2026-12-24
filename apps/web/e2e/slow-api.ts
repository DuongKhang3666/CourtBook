// Stands for the free server that has to wake up: passes every GET on to the API, but late. Only the
// pages rendered on the server ask it. The browser's calls go through the rewrite of the build.
import { createServer } from 'node:http';
import { API_URL, SLOW_API_PORT } from './stack';

/** Long enough for the notice (4 seconds) to be seen before the answer, not a real minute. */
export const SLOW_API_DELAY_MS = 10_000;

export async function startSlowApi() {
  const server = createServer((request, response) => {
    setTimeout(() => {
      fetch(`${API_URL}${request.url}`)
        .then(async (answer) => {
          response.writeHead(answer.status, { 'content-type': 'application/json' });
          response.end(Buffer.from(await answer.arrayBuffer()));
        })
        .catch(() => response.destroy());
    }, SLOW_API_DELAY_MS);
  });
  await new Promise<void>((done, fail) => server.once('error', fail).listen(SLOW_API_PORT, done));
  return () => {
    server.closeAllConnections();
    server.close();
  };
}
