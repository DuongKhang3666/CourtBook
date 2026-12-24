import { Socket } from 'node:net';

const FROM_DATABASE = Symbol('fromDatabaseSocket');

/**
 * The socket the pg driver uses for a database connection. It marks its own errors, because some
 * reach us as plain Node errors that look exactly like a failed outgoing HTTP call: a host name
 * with several addresses (localhost, Neon) fails with an AggregateError the adapter passes on.
 */
export function databaseSocket() {
  const socket = new Socket();
  // Added before the driver's own listeners, so the error is marked before anyone receives it
  socket.on('error', (error) => Object.assign(error, { [FROM_DATABASE]: true }));
  return socket;
}

export const isFromDatabaseSocket = (error: Error) => FROM_DATABASE in error;
