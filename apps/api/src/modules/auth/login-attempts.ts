import { Inject, Injectable } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { ENV, type Env } from '../../common/config/env';

export const MAX_FAILURES = 20;
export const WINDOW_MS = 5 * 60 * 1000;
export const MAX_EMAILS = 10_000;

type Window = { failures: number; endsAt: number };

/**
 * Limits wrong passwords per email, whatever the IP address. `@RateLimit` counts per address, and
 * someone who calls the API directly can write a new fake address into every request.
 *
 * The numbers are a compromise, because a limit per email also lets a stranger block someone else:
 * - 20 is twice what one address may try in the same time, so one person cannot block an account.
 * - A block ends by itself after at most 5 minutes, and people already signed in never notice it.
 *
 * Kept in memory: a blocked request costs no database query, and a restart loses 5 minutes of
 * counting at most. With several API servers each would count on its own.
 */
@Injectable()
export class LoginAttempts {
  /** A window is added when it starts and all last equally long, so the oldest one is first. */
  private readonly windows = new Map<string, Window>();

  constructor(@Inject(ENV) private readonly env: Env) {}

  get size() {
    return this.windows.size;
  }

  /**
   * Runs `check`, which returns null for wrong credentials. Throws 429 without running it when the
   * email has no attempts left. Unknown emails count too, or the answer would reveal which exist.
   */
  async limit<T>(email: string, check: () => Promise<T | null>): Promise<T | null> {
    if (!this.env.RATE_LIMIT_ENABLED) return check();

    const window = this.windowOf(email);
    if (window.failures >= MAX_FAILURES) throw new ThrottlerException();
    // Counted before the check, not after: otherwise many requests at once would all get through
    window.failures++;

    let result: T | null;
    try {
      result = await check();
    } catch (error) {
      // Nobody learned whether the password was right (server busy, database down)
      window.failures--;
      if (window.failures === 0) this.windows.delete(email);
      throw error;
    }

    // The right password clears the count, so an account shared by many people stays usable
    if (result !== null) this.windows.delete(email);
    this.removeOldest();
    return result;
  }

  private windowOf(email: string): Window {
    const now = Date.now();
    const current = this.windows.get(email);
    if (current && current.endsAt > now) return current;

    const window = { failures: 0, endsAt: now + WINDOW_MS };
    this.windows.delete(email); // so that the new window goes to the end of the map
    this.windows.set(email, window);
    return window;
  }

  /**
   * Keeps the memory bounded when someone sends millions of emails. Runs only after a finished
   * check, so pushing out the count of one email costs an attacker 10,000 password hashes.
   */
  private removeOldest() {
    const now = Date.now();
    for (const [email, window] of this.windows) {
      if (window.endsAt > now && this.windows.size <= MAX_EMAILS) return;
      this.windows.delete(email);
    }
  }
}
