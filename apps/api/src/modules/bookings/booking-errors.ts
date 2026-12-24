import { BUSINESS_ERROR_MESSAGES, type BusinessErrorCode } from '@courtbook/shared';
import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';

/**
 * 409: the request itself is fine, but the clock or the data does not allow it right now.
 * A request that could never work is a 400 from ZodValidationPipe.
 */
export const refused = (code: BusinessErrorCode) =>
  new AppException(code, BUSINESS_ERROR_MESSAGES[code], HttpStatus.CONFLICT);

/** Nothing was saved. The customer may press the button again. */
export const tooBusy = () =>
  new AppException(
    'DATABASE_UNAVAILABLE',
    'Hệ thống đang quá tải nên chưa xử lý được yêu cầu. Vui lòng thử lại sau ít giây.',
    HttpStatus.SERVICE_UNAVAILABLE,
  );

/** Error codes of PostgreSQL. */
export const EXCLUSION_VIOLATION = '23P01';
export const UNIQUE_VIOLATION = '23505';
export const DEADLOCK_DETECTED = '40P01';

/** The PostgreSQL code behind a Prisma error. Prisma has no code of its own for 23P01. */
export function postgresCodeOf(error: unknown): string | undefined {
  const { meta } = error as {
    meta?: { driverAdapterError?: { cause?: { originalCode?: string } } };
  };
  return meta?.driverAdapterError?.cause?.originalCode;
}
