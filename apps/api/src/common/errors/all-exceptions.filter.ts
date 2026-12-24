import type { ErrorCode, ErrorResponse } from '@courtbook/shared';
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppException } from './app.exception';

type DefaultError = { code: ErrorCode; message: string };

const INTERNAL_ERROR: DefaultError = {
  code: 'INTERNAL_ERROR',
  message: 'Có lỗi ở máy chủ. Vui lòng thử lại.',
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
    const status = statusOf(exception);

    // Full details stay in the server log. The query string is left out because it may hold tokens.
    if (status >= 500) {
      this.logger.error(`[${requestId}] ${request.method} ${request.path}`, describe(exception));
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
            ...(DEFAULTS[status] ?? (status < 500 ? DEFAULTS[400]! : INTERNAL_ERROR)),
            details: {},
            requestId,
          };

    response.status(status).json(body);
  }
}

function describe(exception: unknown): string {
  if (!(exception instanceof Error)) return String(exception);
  // Prisma prints the whole query in this error, which can include emails and password hashes
  if (exception.name === 'PrismaClientValidationError') {
    const frames = (exception.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line));
    return [`${exception.name} (message hidden: it repeats the query data)`, ...frames].join('\n');
  }
  return exception.stack ?? exception.message;
}

function statusOf(exception: unknown): number {
  if (exception instanceof HttpException) return exception.getStatus();
  // Errors from Express middleware (bad JSON, body too large) carry their own 4xx status
  const status = (exception as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : 500;
}
