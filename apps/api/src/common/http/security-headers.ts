import type { NextFunction, Request, Response } from 'express';

/** Headers for the API's own responses. The web app sets the headers for its pages. */
export function securityHeaders(_request: Request, response: Response, next: NextFunction) {
  response.setHeader('X-Content-Type-Options', 'nosniff'); // do not guess content types
  response.setHeader('X-Frame-Options', 'DENY'); // no framing, against clickjacking
  response.setHeader('Referrer-Policy', 'no-referrer'); // URLs may carry ids
  next();
}
