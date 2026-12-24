import { ArgumentsHost, HttpStatus, Logger, NotFoundException } from '@nestjs/common';
import { AllExceptionsFilter } from '../../src/common/errors/all-exceptions.filter';
import { AppException } from '../../src/common/errors/app.exception';

function run(exception: unknown) {
  const response = {
    locals: { requestId: 'req-1' },
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  };
  const request = { method: 'GET', path: '/api/v1/test' };
  const host = {
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
  } as unknown as ArgumentsHost;

  new AllExceptionsFilter().catch(exception, host);

  return {
    status: response.status.mock.calls[0]?.[0] as number,
    body: response.json.mock.calls[0]?.[0] as unknown,
  };
}

describe('AllExceptionsFilter', () => {
  let logged: jest.SpyInstance;

  beforeEach(() => {
    logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('keeps the code, message and details of an AppException', () => {
    const result = run(
      new AppException('SLOT_TAKEN', 'Khung giờ đã có người đặt.', HttpStatus.CONFLICT, {
        courtId: 'c1',
      }),
    );

    expect(result).toEqual({
      status: 409,
      body: {
        code: 'SLOT_TAKEN',
        message: 'Khung giờ đã có người đặt.',
        details: { courtId: 'c1' },
        requestId: 'req-1',
      },
    });
  });

  it('replaces the text of framework exceptions with a default', () => {
    const result = run(new NotFoundException('Cannot GET /secret'));

    expect(result.status).toBe(404);
    expect(result.body).toMatchObject({ code: 'NOT_FOUND', details: {} });
    expect(JSON.stringify(result.body)).not.toContain('/secret');
    expect(logged).not.toHaveBeenCalled();
  });

  it('hides internal errors from the client and logs them', () => {
    const result = run(new Error('password authentication failed for user "admin"'));

    expect(result.status).toBe(500);
    expect(result.body).toEqual({
      code: 'INTERNAL_ERROR',
      message: 'Có lỗi ở máy chủ. Vui lòng thử lại.',
      details: {},
      requestId: 'req-1',
    });
    expect(logged).toHaveBeenCalled();
  });

  it.each([{ status: 404 }, { statusCode: 403, expose: true }])(
    'treats an internal error carrying %o as a logged 500',
    (extra) => {
      const result = run(Object.assign(new Error('upstream call failed'), extra));

      expect(result.status).toBe(500);
      expect(result.body).toMatchObject({ code: 'INTERNAL_ERROR' });
      expect(logged).toHaveBeenCalled();
    },
  );

  it('does not log the query data that Prisma repeats in a validation error', () => {
    const error = new Error('Invalid `prisma.user.create()` invocation: passwordHash: "s3cret"');
    error.name = 'PrismaClientValidationError';
    error.stack = `${error.name}: ${error.message}\n    at UsersService.create (users.ts:1:1)`;

    run(error);

    const output = JSON.stringify(logged.mock.calls);
    expect(output).toContain('UsersService.create');
    expect(output).not.toContain('s3cret');
  });
});
