import { execFileSync, execSync, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';
import { startPostgres } from '../../api/test/helpers/postgres';
import { startSlowApi } from './slow-api';
import {
  API_PORT,
  API_URL,
  SLOW_API_PORT,
  SLOW_WEB_PORT,
  SLOW_WEB_URL,
  startServer,
  waitUntilReady,
  WEB_PORT,
  WEB_URL,
  VNPAY,
} from './stack';

const webRoot = resolve(__dirname, '..');
const apiRoot = resolve(webRoot, '../api');
const nextCli = resolve(webRoot, 'node_modules/next/dist/bin/next');

/** Returns the function that stops everything again. */
export default async function globalSetup() {
  const database = await startPostgres();
  const servers: ChildProcess[] = [];
  let stopSlowApi = () => {};
  const stop = async () => {
    stopSlowApi();
    servers.forEach((server) => server.kill());
    await database.stop();
  };

  try {
    // Everything is set here, so a .env on the machine cannot change the tests. Fake values only.
    const env = {
      ...process.env,
      NODE_ENV: 'production',
      DATABASE_URL: database.getConnectionUri(),
      JWT_ACCESS_SECRET: 'e2e-access-secret-0123456789-abcdef',
      JWT_REFRESH_SECRET: 'e2e-refresh-secret-0123456789-abcdef',
      WEB_ORIGIN: WEB_URL,
      API_URL,
      PORT: String(API_PORT),
      TRUST_PROXY_HOPS: '0',
      // All tests share one IP address. The limits have their own tests in the API.
      RATE_LIMIT_ENABLED: 'false',
      SCHEDULER_ENABLED: 'false',
      // Never the real ones of .env: the tests sign VNPay's answers themselves
      VNP_TMN_CODE: VNPAY.tmnCode,
      VNP_HASH_SECRET: VNPAY.hashSecret,
      VNP_PAY_URL: VNPAY.payUrl,
      VNP_RETURN_URL: `${WEB_URL}/payment/result`,
    } as const;

    // The demo venues. The seed treats every database as a remote one when NODE_ENV is production.
    execSync('pnpm db:seed', { cwd: apiRoot, env: { ...env, NODE_ENV: 'test' }, stdio: 'pipe' });

    // The address of the API is written into the build, so an existing build cannot be reused
    execFileSync(process.execPath, [nextCli, 'build'], { cwd: webRoot, env, stdio: 'inherit' });

    const api = startServer('dist/main.js', [], apiRoot, env);
    servers.push(api);
    const apiListening = new RegExp(`API listening on http://localhost:${API_PORT}\\b`);
    await waitUntilReady(api, `${API_URL}/api/v1/health`, apiListening);

    const web = startServer(nextCli, ['start', '-p', String(WEB_PORT)], webRoot, env);
    servers.push(web);
    await waitUntilReady(web, WEB_URL, /Ready in/); // printed by `next start` once it listens

    // The same build once more, reading its pages from an API that is slow (sleeping-api.spec.ts).
    // Waited for on a page that asks the API nothing
    stopSlowApi = await startSlowApi();
    const slowEnv = { ...env, API_URL: `http://localhost:${SLOW_API_PORT}` };
    const slowWeb = startServer(nextCli, ['start', '-p', String(SLOW_WEB_PORT)], webRoot, slowEnv);
    servers.push(slowWeb);
    await waitUntilReady(slowWeb, `${SLOW_WEB_URL}/login`, /Ready in/);
  } catch (error) {
    await stop();
    throw error;
  }

  // Read by database.ts. The test processes get a copy of these variables.
  process.env.E2E_DB_CONTAINER = database.getId();
  process.env.E2E_DB_USER = database.getUsername();
  process.env.E2E_DB_NAME = database.getDatabase();

  return stop;
}
