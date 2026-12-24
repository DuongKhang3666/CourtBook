import { PrismaPg } from '@prisma/adapter-pg';
import { DatabaseClient } from './database-client';
import { databaseSocket } from './database-socket';

/**
 * The driver stops waiting for an answer after this long, for example when the network went silent
 * without closing the connection. Longer than a booking may wait for its locks (10 s).
 * Set in the client because Neon's pooler rejects `statement_timeout` as a startup option.
 */
const QUERY_TIMEOUT_MS = 15_000;

/**
 * The only way this app connects to PostgreSQL: every session runs in UTC.
 *
 * adapter-pg sends times without an offset and PostgreSQL reads them in the session's time zone.
 * On a server set to Asia/Ho_Chi_Minh they would be stored 7 hours early, and reading them back
 * through Prisma would hide it.
 *
 * It is set as a startup option, not with `SET`, because a connection pooler in transaction mode
 * (Neon, PgBouncer) gives each transaction any server connection.
 */
export function createAdapter(databaseUrl: string, connectionTimeoutMillis: number) {
  return new PrismaPg({
    ...utcConnection(databaseUrl),
    connectionTimeoutMillis,
    query_timeout: QUERY_TIMEOUT_MS,
    Client: DatabaseClient,
    stream: databaseSocket, // lets network errors be told apart from those of other calls
  });
}

function utcConnection(databaseUrl: string) {
  const url = new URL(databaseUrl);
  const given = url.searchParams.get('options');
  if (given === null) return { connectionString: databaseUrl, options: '-c TimeZone=UTC' };

  // The driver lets the connection string override the settings object, so the two are merged.
  // Ours comes last: PostgreSQL uses the last value.
  url.searchParams.delete('options');
  return { connectionString: url.toString(), options: `${given} -c TimeZone=UTC` };
}
