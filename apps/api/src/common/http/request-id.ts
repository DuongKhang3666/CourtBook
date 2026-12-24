import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export const REQUEST_ID_HEADER = 'x-request-id';

/** Gives every request an id that appears in the response header, error body and server log. */
export function requestId(_request: Request, response: Response, next: NextFunction) {
  // Always generated here: a client-supplied value could be used to forge log lines
  const id = randomUUID();
  response.locals.requestId = id;
  response.setHeader(REQUEST_ID_HEADER, id);
  next();
}
