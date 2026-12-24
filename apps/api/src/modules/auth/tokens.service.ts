import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ENV, type Env } from '../../common/config/env';

export const ACCESS_TOKEN_SECONDS = 15 * 60;

/**
 * Signs and checks the two JWTs. Each kind has its own secret (env.ts makes sure they differ), so
 * a refresh token is never accepted as an access token, or the other way round.
 *
 * A token says only who the user is. Role and lock status are read from the database, because a
 * copy in the token would stay valid after an admin changes them.
 */
@Injectable()
export class TokensService {
  constructor(
    private readonly jwt: JwtService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  signAccess(userId: string) {
    return this.jwt.signAsync(
      { sub: userId },
      {
        secret: this.env.JWT_ACCESS_SECRET,
        algorithm: 'HS256',
        expiresIn: ACCESS_TOKEN_SECONDS,
      },
    );
  }

  signRefresh(userId: string, expiresAt: Date) {
    return this.jwt.signAsync(
      // The random id keeps two tokens signed in the same second different
      { sub: userId, jti: randomUUID(), exp: Math.floor(expiresAt.getTime() / 1000) },
      { secret: this.env.JWT_REFRESH_SECRET, algorithm: 'HS256' },
    );
  }

  verifyAccess(token: unknown) {
    return this.verify(token, this.env.JWT_ACCESS_SECRET);
  }

  verifyRefresh(token: unknown) {
    return this.verify(token, this.env.JWT_REFRESH_SECRET);
  }

  /** The user id, or null when the token is missing, forged or expired. */
  private async verify(token: unknown, secret: string): Promise<string | null> {
    if (typeof token !== 'string') return null;
    try {
      // The algorithm is fixed here. Otherwise the token itself would choose it, "none" included.
      const { sub } = await this.jwt.verifyAsync<{ sub: string }>(token, {
        secret,
        algorithms: ['HS256'],
      });
      return sub;
    } catch {
      return null;
    }
  }
}
