import { PrismaPg } from '@prisma/adapter-pg';
import { databaseSocket } from './database-socket';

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
