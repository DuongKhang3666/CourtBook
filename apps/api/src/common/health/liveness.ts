import type { Request, Response } from 'express';

/**
 * "The process is up", without touching the database. For the host's health check: it asks every
 * few seconds, and a query each time would keep a database that sleeps when idle (Neon) awake.
 *
 * It also tells the caller which address the API sees for them, to set TRUST_PROXY_HOPS after a
 * deployment (see docs/deploy.md). A caller learns nothing but their own address and the proxies.
 */
export function liveness(request: Request, response: Response) {
  response.json({
    status: 'ok',
    clientIp: request.ip,
    forwardedFor: request.headers['x-forwarded-for'] ?? null,
  });
}
