import { execFileSync, spawn, type ChildProcess } from 'node:child_process';

// Each run takes free ports from the operating system, so two runs on one machine (two worktrees)
// and `pnpm dev` never meet. The first process of a run, Playwright's runner, picks them. The test
// processes it starts inherit the variable and so agree on the addresses.
function pickPorts(count: number) {
  // All held open together, so no port is handed out twice. In a child process, because the config
  // that reads these cannot wait for a promise
  const script = `
    const net = require('node:net');
    const servers = Array.from({ length: ${count} }, () => net.createServer());
    Promise.all(servers.map((s) => new Promise((done) => s.listen(0, done)))).then(() => {
      console.log(servers.map((s) => s.address().port).join(','));
      servers.forEach((s) => s.close());
    });`;
  return execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' }).trim();
}

process.env.E2E_PORTS ??= pickPorts(4);

export const [API_PORT, WEB_PORT, SLOW_API_PORT, SLOW_WEB_PORT] = process.env.E2E_PORTS.split(
  ',',
).map(Number) as [number, number, number, number];
export const WEB_URL = `http://localhost:${WEB_PORT}`;
export const API_URL = `http://localhost:${API_PORT}`;
/** A second web server of the same build, whose pages read from an API that answers late. */
export const SLOW_WEB_URL = `http://localhost:${SLOW_WEB_PORT}`;

/** A VNPay account that does not exist. Its page is stood in for, so nothing reaches VNPay. */
export const VNPAY = {
  tmnCode: 'E2ETMN01',
  hashSecret: 'e2e-vnpay-hash-secret-not-a-real-one',
  payUrl: 'https://sandbox.vnpaytest.vn/paymentv2/vpcpay.html',
};

/** Runs a Node script without a shell, so that `kill()` reaches the server itself on Windows too. */
export function startServer(script: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
  return spawn(process.execPath, [script, ...args], {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/**
 * Waits until the server just started says that it listens, and then until `url` answers 200.
 * An answer alone proves nothing: it could come from another program on that port, while ours is
 * still on its way to failing with "port in use". Fails at once when the process stops.
 */
export async function waitUntilReady(server: ChildProcess, url: string, listening: RegExp) {
  let output = '';
  server.stdout?.on('data', (chunk) => (output += chunk));
  server.stderr?.on('data', (chunk) => (output += chunk));

  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline && server.exitCode === null) {
    const isUp =
      listening.test(output) &&
      (await fetch(url).then(
        (response) => response.ok,
        () => false,
      ));
    if (isUp) return;
    await new Promise((done) => setTimeout(done, 200));
  }
  throw new Error(`No server at ${url}. Its output:\n${output}`);
}
