import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';

// Not 3000 and 4000, so the tests can run while `pnpm dev` is running
export const WEB_PORT = 3100;
export const API_PORT = 4100;
export const WEB_URL = `http://localhost:${WEB_PORT}`;
export const API_URL = `http://localhost:${API_PORT}`;

/** Otherwise the tests could talk to a server that someone else left running there. */
export function assertPortIsFree(port: number) {
  return new Promise<void>((done, fail) => {
    const probe = createServer()
      .once('error', () => fail(new Error(`Port ${port} is in use. Stop that program first.`)))
      .listen(port, () => probe.close(() => done()));
  });
}

/** Runs a Node script without a shell, so that `kill()` reaches the server itself on Windows too. */
export function startServer(script: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
  return spawn(process.execPath, [script, ...args], {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** Waits until `url` answers 200. Fails at once, with the output, when the process stops. */
export async function waitUntilReady(server: ChildProcess, url: string) {
  let output = '';
  server.stdout?.on('data', (chunk) => (output += chunk));
  server.stderr?.on('data', (chunk) => (output += chunk));

  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const isUp = await fetch(url).then(
      (response) => response.ok,
      () => false,
    );
    if (server.exitCode !== null) break;
    if (isUp) return;
    await new Promise((done) => setTimeout(done, 200));
  }
  throw new Error(`No server at ${url}. Its output:\n${output}`);
}
