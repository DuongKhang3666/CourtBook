import type { ErrorCode } from '@courtbook/shared';
import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * The exception to throw from feature code.
 * `message` is shown to users (write it in Vietnamese), `code` is what clients branch on.
 */
export class AppException extends HttpException {
  constructor(
    readonly code: ErrorCode,
    message: string,
    status: HttpStatus,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message, status);
  }
}
