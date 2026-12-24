import type { ErrorCode, ErrorResponse } from '@courtbook/shared';
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { describeError } from '../logging/describe-error';
import { isDatabaseUnavailable } from '../prisma/is-database-unavailable';
import { AppException } from './app.exception';

type DefaultError = { code: ErrorCode; message: string };

const INTERNAL_ERROR: DefaultError = {
  code: 'INTERNAL_ERROR',
  message: 'Có lỗi ở máy chủ. Vui lòng thử lại.',
};

const UNAVAILABLE: DefaultError = {
  code: 'DATABASE_UNAVAILABLE',
  message: 'Hệ thống đang tạm gián đoạn. Vui lòng thử lại sau.',
};

const DEFAULTS: Record<number, DefaultError> = {
  400: { code: 'BAD_REQUEST', message: 'Yêu cầu không hợp lệ.' },
  401: { code: 'UNAUTHORIZED', message: 'Bạn cần đăng nhập để tiếp tục.' },
  403: { code: 'FORBIDDEN', message: 'Bạn không có quyền thực hiện thao tác này.' },
  404: { code: 'NOT_FOUND', message: 'Không tìm thấy nội dung bạn yêu cầu.' },
  409: { code: 'CONFLICT', message: 'Dữ liệu vừa thay đổi. Vui lòng thử lại.' },
  413: { code: 'PAYLOAD_TOO_LARGE', message: 'Dữ liệu gửi lên quá lớn.' },
  429: { code: 'TOO_MANY_REQUESTS', message: 'Bạn thao tác quá nhanh. Vui lòng đợi một chút.' },
};

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const requestId = String(response.locals.requestId ?? '');
    const unavailable = isDatabaseUnavailable(exception);
    const status = unavailable ? 503 : statusOf(exception);

    // Full details stay in the server log. The query string is left out because it may hold tokens.
    if (status >= 500) {
      this.logger.error(
        `[${requestId}] ${request.method} ${request.path}`,
        describeError(exception),
      );
    }

    // Only AppException carries text meant for the client. Everything else gets a safe default.
    const body: ErrorResponse =
      exception instanceof AppException
        ? {
            code: exception.code,
            message: exception.message,
            details: exception.details,
            requestId,
          }
        : {
            ...(unavailable
              ? UNAVAILABLE
              : (DEFAULTS[status] ?? (status < 500 ? DEFAULTS[400]! : INTERNAL_ERROR))),
            details: {},
            requestId,
          };

    response.status(status).json(body);
  }
}

// Nest has already turned errors from Express itself (bad JSON, body too large) into HttpException.
// A `status` property on any other error says nothing about our response, so it is a 500.
function statusOf(exception: unknown): number {
  return exception instanceof HttpException ? exception.getStatus() : 500;
}
