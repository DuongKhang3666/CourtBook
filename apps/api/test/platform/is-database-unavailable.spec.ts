import { isDatabaseUnavailable } from '../../src/common/prisma/is-database-unavailable';

/** An error shaped like the ones seen from Prisma 7 with adapter-pg. */
function prismaError(code: string, message = '', cause?: Record<string, string>) {
  return Object.assign(new Error(message), {
    name: 'PrismaClientKnownRequestError',
    code,
    meta: cause ? { driverAdapterError: { cause } } : {},
  });
}

describe('isDatabaseUnavailable', () => {
  it.each([
    new Error('timeout exceeded when trying to connect'),
    new Error('Connection terminated due to connection timeout'),
    new Error('Connection terminated unexpectedly'),
    // The connection broke in the middle of a transaction, and the next query used it
    new Error('Client has encountered a connection error and is not queryable'),
    prismaError('P1001'),
    // What the adapter cannot translate keeps the socket code of Node
    prismaError('ECONNREFUSED'),
    prismaError('EADDRINUSE'),
    prismaError('EHOSTUNREACH'),
    prismaError('P1017'),
    prismaError('P2037'),
    prismaError('P2028', 'Transaction API error: Unable to start a transaction in the given time.'),
    // Raw queries report everything as P2010, the reason is in the driver cause
    prismaError('P2010', '', { kind: 'DatabaseNotReachable' }),
    prismaError('P2010', '', { kind: 'postgres', originalCode: '57P01' }),
    prismaError('P2010', '', { kind: 'postgres', originalCode: '53300' }),
    // Neon's pooler gives up waiting for a server connection
    prismaError('P2010', '', {
      kind: 'postgres',
      originalCode: '08P01',
      originalMessage: 'query_wait_timeout',
    }),
  ])('is true for %s', (error) => {
    expect(isDatabaseUnavailable(error)).toBe(true);
  });

  it.each([
    new Error('boom'),
    new TypeError('Connection terminated unexpectedly'),
    new Error('Cannot use a pool after calling end on the pool'),
    prismaError('P2002', '', { kind: 'UniqueConstraintViolation', originalCode: '23505' }),
    prismaError('P2025'),
    // The code held the transaction open too long, or used it after it ended
    prismaError('P2028', 'Transaction API error: Transaction already closed.'),
    prismaError('P2010', '', { kind: 'postgres', originalCode: '57014' }),
    prismaError('P2010', '', {
      kind: 'postgres',
      originalCode: '08P01',
      originalMessage: 'bind message supplies 1 parameters, but prepared statement requires 2',
    }),
    // The same socket codes outside Prisma: an outgoing HTTP call, not the database
    Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:443'), { code: 'ECONNREFUSED' }),
    new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }),
    'timeout exceeded when trying to connect',
    undefined,
  ])('is false for %s', (error) => {
    expect(isDatabaseUnavailable(error)).toBe(false);
  });
});
