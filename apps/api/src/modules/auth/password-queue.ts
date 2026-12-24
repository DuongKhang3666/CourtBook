import { Inject, Injectable } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { ENV, type Env } from '../../common/config/env';

export const MAX_PENDING = 10;

/**
 * Hashes one password at a time. Argon2 is slow on purpose, and on the free server (0.1 CPU) four
 * at once made every other request about 100 times slower without hashing more per second.
 *
 * When 10 are already waiting (about 3 seconds of work there) further ones get 429, so a flood of
 * logins with ever new emails and addresses stops at the login and the rest of the site keeps
 * working.
 */
@Injectable()
export class PasswordQueue {
  private pending = 0;
  private last: Promise<unknown> = Promise.resolve();

  constructor(@Inject(ENV) private readonly env: Env) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.env.RATE_LIMIT_ENABLED && this.pending >= MAX_PENDING) throw new ThrottlerException();

    this.pending++;
    const result = this.last.then(task);
    this.last = result.catch(() => undefined); // a failed task must not stop the ones behind it
    try {
      return await result;
    } finally {
      this.pending--;
    }
  }
}
