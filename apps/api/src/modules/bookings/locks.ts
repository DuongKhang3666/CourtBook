import type { Prisma } from '../../generated/prisma/client';

// Row locks, held until the transaction ends. Every flow takes them in the same order: users,
// then courts. If one flow locked a court first and another a user first, each could wait for the
// other forever (a deadlock).
//
// NO KEY UPDATE is enough to make these flows wait for each other, and unlike FOR UPDATE it does
// not block inserts that only refer to the row through a foreign key.

/** Makes the bookings of one customer run one after another, so that they can be counted. */
export const lockUser = (tx: Prisma.TransactionClient, userId: string) =>
  tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;

/** Makes bookings and price changes of one court run one after another. */
export const lockCourt = (tx: Prisma.TransactionClient, courtId: string) =>
  tx.$queryRaw`SELECT id FROM courts WHERE id = ${courtId}::uuid FOR NO KEY UPDATE`;
