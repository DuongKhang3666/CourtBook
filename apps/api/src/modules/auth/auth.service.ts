import { randomUUID } from 'node:crypto';
import {
  BUSINESS_ERROR_MESSAGES,
  type LoginRequest,
  type RegisterRequest,
  type User,
} from '@courtbook/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { type Account, UsersService } from '../users/users.service';
import { LoginAttempts } from './login-attempts';
import { PasswordQueue } from './password-queue';
import { hashPassword, verifyPassword } from './passwords';
import { accountDisabled, SessionsService, type SessionTokens } from './sessions.service';

@Injectable()
export class AuthService {
  // The hash of a password nobody knows, see checkPassword()
  private readonly unknownUserHash = hashPassword(randomUUID());

  constructor(
    private readonly users: UsersService,
    private readonly sessions: SessionsService,
    private readonly attempts: LoginAttempts,
    private readonly queue: PasswordQueue,
  ) {}

  /** Creates the account and signs in. */
  async register(
    { password, ...profile }: RegisterRequest,
    previousRefreshToken: unknown,
  ): Promise<{ user: User; tokens: SessionTokens }> {
    const user = await this.users.create({
      ...profile,
      passwordHash: await this.queue.run(() => hashPassword(password)),
    });
    return { user, tokens: await this.sessions.start(user.id, previousRefreshToken) };
  }

  async login(
    { email, password }: LoginRequest,
    previousRefreshToken: unknown,
  ): Promise<{ user: User; tokens: SessionTokens }> {
    // Both limits come first, so that a refused request costs neither a query nor a hash
    const account = await this.attempts.limit(email, () =>
      this.queue.run(() => this.checkPassword(email, password)),
    );

    if (!account) {
      throw new AppException(
        'INVALID_CREDENTIALS',
        BUSINESS_ERROR_MESSAGES.INVALID_CREDENTIALS,
        HttpStatus.UNAUTHORIZED,
      );
    }
    // After the password check, so that only the owner of the account learns that it is locked
    if (!account.isActive) throw accountDisabled();

    const tokens = await this.sessions.start(account.user.id, previousRefreshToken);
    return { user: account.user, tokens };
  }

  /** The account, or null when the email or the password is wrong. */
  private async checkPassword(email: string, password: string): Promise<Account | null> {
    const account = await this.users.findCredentials(email);

    // Also hash when the email is unknown. A faster answer would reveal which emails exist.
    const passwordHash = account?.passwordHash ?? (await this.unknownUserHash);
    const isCorrect = await verifyPassword(passwordHash, password);
    return isCorrect ? account : null;
  }
}
