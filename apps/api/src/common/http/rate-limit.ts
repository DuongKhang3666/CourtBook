import { applyDecorators, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ENV, type Env } from '../config/env';

/**
 * Nothing is limited unless a route asks for it with `@RateLimit`, so the VNPay IPN stays open.
 * Counters live in memory: they reset on restart and are not shared between API instances.
 */
export const RateLimitModule = ThrottlerModule.forRootAsync({
  inject: [ENV],
  useFactory: (env: Env) => ({
    // The numbers are placeholders that `@RateLimit` always overrides
    throttlers: [{ limit: 60, ttl: 60_000 }],
    skipIf: () => !env.RATE_LIMIT_ENABLED,
  }),
});

/**
 * Allows `limit` requests per client IP to this route in each window, then answers 429.
 * Usage: `@RateLimit(5, 60)` on a controller method.
 */
export function RateLimit(limit: number, windowSeconds: number) {
  return applyDecorators(
    UseGuards(ThrottlerGuard),
    Throttle({ default: { limit, ttl: windowSeconds * 1000 } }),
  );
}
