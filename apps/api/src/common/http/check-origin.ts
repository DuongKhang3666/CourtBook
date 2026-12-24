import { HttpStatus } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { AppException } from '../errors/app.exception';

// These methods must not change data, so they need no check (the VNPay IPN is a GET)
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence: auth cookies are sent automatically, so a data-changing request must also prove
 * it comes from our web app. Browsers set `Origin` themselves and a page cannot fake it.
 *
 * A missing header is rejected too: browsers send it on every non-GET request, and no server
 * calls us with one of these methods. Failing closed is safer than guessing.
 */
export function checkOrigin(webOrigin: string) {
  const allowed = new URL(webOrigin).origin; // drops a trailing slash or path

  return (request: Request, _response: Response, next: NextFunction) => {
    if (SAFE_METHODS.has(request.method) || request.headers.origin === allowed) return next();

    next(
      new AppException(
        'FORBIDDEN',
        'Yêu cầu không đến từ trang CourtBook nên bị từ chối.',
        HttpStatus.FORBIDDEN,
      ),
    );
  };
}
