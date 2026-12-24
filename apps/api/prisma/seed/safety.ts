import { LOCAL_ADMIN_PASSWORD } from './demo-data';

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/**
 * Decides whether the seed may run on this database, and with which ADMIN password.
 *
 * On this machine it just runs. Anywhere else both variables are required:
 * - SEED_REMOTE_HOST: the host of that database, typed out. A simple "yes" could stay in a .env
 *   file and allow the next, wrong database as well.
 * - SEED_ADMIN_PASSWORD: the password in this public repository must not open a real site.
 */
export function checkTarget(env: Record<string, string | undefined>) {
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is missing. Copy .env.example to .env.');

  let url: URL;
  try {
    url = new URL(env.DATABASE_URL);
  } catch {
    // The original error would print the connection string, which contains the password
    throw new Error('DATABASE_URL is not a valid connection string.');
  }
  // The driver lets "?host=" in the connection string replace the host in front of it
  const hosts = [url.hostname, ...url.searchParams.getAll('host')];
  const isLocal =
    env.NODE_ENV !== 'production' && hosts.every((host) => LOCAL_HOSTS.includes(host));
  const databaseUrl = env.DATABASE_URL;
  const target = `${[url.host, ...hosts.slice(1)].join(', ')}${url.pathname}`;

  if (isLocal) {
    return {
      databaseUrl,
      target,
      adminPassword: env.SEED_ADMIN_PASSWORD || LOCAL_ADMIN_PASSWORD,
    };
  }

  if (hosts.length > 1 || env.SEED_REMOTE_HOST !== url.hostname) {
    throw new Error(
      `${target} is not a local database. To seed it anyway, set SEED_REMOTE_HOST to its host name.`,
    );
  }
  const adminPassword = env.SEED_ADMIN_PASSWORD ?? '';
  if (adminPassword.length < 12 || adminPassword === LOCAL_ADMIN_PASSWORD) {
    throw new Error(
      'Outside a local database, set SEED_ADMIN_PASSWORD to a secret of at least 12 characters.',
    );
  }
  return { databaseUrl, target, adminPassword };
}
