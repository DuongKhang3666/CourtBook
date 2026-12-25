import type { NextFunction, Request, Response } from 'express';

/**
 * People who open the bare address of the API (the deployment link on GitHub) are sent to the web
 * app instead of seeing "Cannot GET /". The target comes from the configuration only, never from
 * the request, so the link cannot be used to send someone to another site.
 *
 * 302, not 301: browsers remember a 301, also after the address of the web app has changed.
 */
export function redirectToWeb(webOrigin: string) {
  const target = new URL(webOrigin).origin;

  return (request: Request, response: Response, next: NextFunction) => {
    const isFrontDoor = request.path === '/' && ['GET', 'HEAD'].includes(request.method);
    if (!isFrontDoor) return next();

    response.redirect(302, target);
  };
}
