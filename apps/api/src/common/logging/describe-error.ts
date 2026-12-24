/**
 * The only form in which an error may reach the log.
 *
 * Database errors carry data: Prisma repeats query values in the message, and PostgreSQL puts the
 * whole failing row (password hash included) in `detail`. So for them nothing is copied except
 * identifiers and the stack frames.
 */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);

  const parts = [isDatabaseError(error) ? describeDatabaseError(error) : (error.stack ?? '')];
  // Never print the error object itself: its extra properties are not under our control
  if (error.cause instanceof Error) parts.push(`Caused by: ${describeError(error.cause)}`);
  return parts.join('\n');
}

function isDatabaseError(error: Error): error is DatabaseError {
  return /^(PrismaClient\w*Error|DriverAdapterError)$/.test(error.name);
}

type DriverCause = { originalCode?: string; originalMessage?: string };
type DatabaseError = Error & {
  code?: string;
  cause?: DriverCause;
  meta?: { modelName?: string; driverAdapterError?: { cause?: DriverCause } };
};

function describeDatabaseError(error: DatabaseError): string {
  const driver = error.meta?.driverAdapterError?.cause ?? error.cause;
  const sqlState = driver?.originalCode;
  // Class 23 is "constraint violation". Its message names the constraint, which is safe and useful.
  const constraint = sqlState?.startsWith('23')
    ? /constraint "(\w+)"/.exec(driver?.originalMessage ?? '')?.[1]
    : undefined;

  const facts = [error.name, error.code, error.meta?.modelName, sqlState, constraint];
  // Frames are taken from after the message, which may itself contain lines that look like frames
  const stack = error.stack ?? '';
  const afterMessage = error.message ? (stack.split(error.message).at(-1) ?? '') : stack;
  const frames = afterMessage.split('\n').filter((line) => /^\s+at /.test(line));

  return [`${facts.filter(Boolean).join(' ')} (message hidden)`, ...frames].join('\n');
}
