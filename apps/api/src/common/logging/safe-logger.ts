import { ConsoleLogger } from '@nestjs/common';
import { describeError } from './describe-error';

const clean = (value: unknown) => (value instanceof Error ? describeError(value) : value);

/**
 * Nest's logger, except that errors are reduced to `describeError` first. Installed in main.ts,
 * so it covers every `new Logger(...)`, including the one that reports failed scheduled jobs.
 *
 * It can only clean error objects. Do not pass `error.message` or `error.stack` as a string.
 */
export class SafeLogger extends ConsoleLogger {
  override log(...args: unknown[]) {
    super.log(...(args.map(clean) as [unknown]));
  }
  override warn(...args: unknown[]) {
    super.warn(...(args.map(clean) as [unknown]));
  }
  override error(...args: unknown[]) {
    super.error(...(args.map(clean) as [unknown]));
  }
  override fatal(...args: unknown[]) {
    super.fatal(...(args.map(clean) as [unknown]));
  }
  override debug(...args: unknown[]) {
    super.debug(...(args.map(clean) as [unknown]));
  }
  override verbose(...args: unknown[]) {
    super.verbose(...(args.map(clean) as [unknown]));
  }
}
