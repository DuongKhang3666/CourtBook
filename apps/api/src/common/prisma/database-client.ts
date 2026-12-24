import { Client, type ClientConfig } from 'pg';

/** What the driver throws when `query_timeout` runs out. */
export const QUERY_TIMEOUT_MESSAGE = 'Query read timeout';

/**
 * The driver's client, except that a connection is thrown away when a query on it times out.
 * By itself the driver only stops waiting: inside a transaction the connection goes back to the
 * pool still busy with that query, and later requests that get it time out too.
 */
export class DatabaseClient extends Client {
  constructor(config?: string | ClientConfig) {
    super(config);
    const query = this.query.bind(this) as (...args: unknown[]) => unknown;
    this.query = ((...args: unknown[]) => {
      const result = query(...args);
      // With a callback there is no promise: that is the pool's own path, which already drops
      if (result instanceof Promise) {
        result.catch((error: Error) => {
          // `end` closes the socket at once when a query is still running
          if (error.message === QUERY_TIMEOUT_MESSAGE) void this.end();
        });
      }
      return result;
    }) as Client['query'];
  }
}
