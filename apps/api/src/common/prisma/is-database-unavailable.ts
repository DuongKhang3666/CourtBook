// Whether an error means "the database could not serve this request right now" (answer 503), as
// opposed to a mistake in our code or our data (answer 500). Deliberately a list of known cases.

// Thrown by the pg driver as plain errors, so the message is all there is to recognise them by
const DRIVER_MESSAGES = new Set([
  'timeout exceeded when trying to connect', // every connection of the pool stayed busy
  'Connection terminated due to connection timeout',
  'Connection terminated unexpectedly',
]);
// Not reachable, timed out, connection closed, pool timeout, too many connections
const PRISMA_CODES = new Set(['P1001', 'P1002', 'P1008', 'P1017', 'P2024', 'P2037']);
const DRIVER_KINDS = new Set([
  'DatabaseNotReachable',
  'ConnectionClosed',
  'SocketTimeout',
  'TooManyConnections',
]);
// SQLSTATE: connection failures, too many connections, server shutting down or starting up
const SQL_STATES = new Set([
  '08000',
  '08001',
  '08003',
  '08004',
  '08006',
  '53300',
  '57P01',
  '57P02',
  '57P03',
]);

type DriverCause = { kind?: string; originalCode?: string; originalMessage?: string };
type DatabaseError = Error & {
  code?: string;
  cause?: DriverCause;
  meta?: { driverAdapterError?: { cause?: DriverCause } };
};

export function isDatabaseUnavailable(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'Error') return DRIVER_MESSAGES.has(error.message);
  if (!/^(PrismaClient\w*Error|DriverAdapterError)$/.test(error.name)) return false;

  const { code, meta, cause } = error as DatabaseError;
  if (code && PRISMA_CODES.has(code)) return true;
  // P2028 also covers misuse of a transaction, which is a bug. Only "could not start" counts.
  if (code === 'P2028') return error.message.includes('Unable to start a transaction');

  // Raw queries all fail with P2010, so the reason has to be read from the driver
  const driver = meta?.driverAdapterError?.cause ?? cause;
  return (
    DRIVER_KINDS.has(driver?.kind ?? '') ||
    SQL_STATES.has(driver?.originalCode ?? '') ||
    // 08P01 is mostly a protocol bug, but Neon's pooler also uses it when it gives up waiting
    (driver?.originalCode === '08P01' && driver.originalMessage === 'query_wait_timeout')
  );
}
