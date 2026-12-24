import { createHash, randomUUID } from 'node:crypto';
import { BUSINESS_ERROR_MESSAGES, type User } from '@courtbook/shared';
import { HttpStatus, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import { UsersService } from '../users/users.service';
import { TokensService } from './tokens.service';

const SESSION_MS = 7 * 24 * 60 * 60 * 1000;

export type SessionTokens = { accessToken: string; refreshToken: string; expiresAt: Date };

export const accountDisabled = () =>
  new AppException(
    'ACCOUNT_DISABLED',
    BUSINESS_ERROR_MESSAGES.ACCOUNT_DISABLED,
    HttpStatus.FORBIDDEN,
  );

/**
 * One login is one "family" of refresh tokens. Each refresh revokes the token it receives and
 * issues the next one, so a family has at most one usable token. When a revoked token comes back,
 * either the user or a thief is holding an old copy. We cannot tell which, so the family ends.
 */
@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly tokens: TokensService,
  ) {}

  /**
   * Starts a session and ends the one this browser had, if any. The new cookies overwrite the old
   * ones, so nobody could log out of the old session any more, yet a copy of it would still work.
   */
  async start(userId: string, previousRefreshToken: unknown): Promise<SessionTokens> {
    const now = Date.now();
    // Expired tokens fail the signature check anyway, so their rows are only clutter
    await this.prisma.refreshToken.deleteMany({
      where: { userId, expiresAt: { lt: new Date(now) } },
    });
    const tokens = await this.issue(this.prisma, userId, randomUUID(), new Date(now + SESSION_MS));
    // Last, so that a failure above leaves the old session alone. In its own transaction, so that
    // it locks only the old user: locking two users at once could deadlock.
    await this.end(previousRefreshToken);
    return tokens;
  }

  async refresh(refreshToken: unknown): Promise<{ user: User; tokens: SessionTokens }> {
    const userId = await this.tokens.verifyRefresh(refreshToken);
    if (!userId) throw new UnauthorizedException();

    // Failures are returned, not thrown: throwing in here would roll back the revocation
    const result = await this.prisma.$transaction(async (tx) => {
      await lockUser(tx, userId);
      const stored = await findToken(tx, refreshToken as string);
      const account = await this.users.findAccount(userId, tx);
      if (!stored || !account) return 'INVALID';

      if (stored.revokedAt) {
        await revokeFamily(tx, stored.familyId);
        this.logger.warn(`Revoked refresh token used again, family ${stored.familyId} ended`);
        return 'INVALID';
      }
      if (!account.isActive) {
        await revokeFamily(tx, stored.familyId);
        return 'DISABLED';
      }

      await tx.refreshToken.update({ where: { id: stored.id }, data: { revokedAt: new Date() } });
      // The new token keeps the old expiry: a session ends 7 days after login, even a stolen one
      const tokens = await this.issue(tx, userId, stored.familyId, stored.expiresAt);
      return { user: account.user, tokens };
    });

    if (result === 'INVALID') throw new UnauthorizedException();
    if (result === 'DISABLED') throw accountDisabled();
    return result;
  }

  /** Ends the session the token belongs to. Does nothing when there is none. */
  async end(refreshToken: unknown): Promise<void> {
    const userId = await this.tokens.verifyRefresh(refreshToken);
    if (!userId) return;

    await this.prisma.$transaction(async (tx) => {
      await lockUser(tx, userId);
      const stored = await findToken(tx, refreshToken as string);
      if (stored) await revokeFamily(tx, stored.familyId);
    });
  }

  private async issue(
    db: Prisma.TransactionClient,
    userId: string,
    familyId: string,
    expiresAt: Date,
  ): Promise<SessionTokens> {
    const [accessToken, refreshToken] = await Promise.all([
      this.tokens.signAccess(userId),
      this.tokens.signRefresh(userId, expiresAt),
    ]);
    await db.refreshToken.create({
      data: { userId, familyId, expiresAt, tokenHash: hashToken(refreshToken) },
    });
    return { accessToken, refreshToken, expiresAt };
  }
}

/**
 * A stolen database must not contain usable tokens. A fast hash is enough here: unlike a password,
 * a signed random token cannot be guessed.
 */
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const findToken = (tx: Prisma.TransactionClient, token: string) =>
  tx.refreshToken.findUnique({ where: { tokenHash: hashToken(token) } });

const revokeFamily = (tx: Prisma.TransactionClient, familyId: string) =>
  tx.refreshToken.updateMany({
    where: { familyId, revokedAt: null },
    data: { revokedAt: new Date() },
  });

/**
 * Makes refresh and logout of one user run one after another, until the transaction ends.
 * Locking only the token row is not enough: a revocation could miss the new token that another
 * request is inserting into the same family at that moment.
 */
const lockUser = (tx: Prisma.TransactionClient, userId: string) =>
  tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
