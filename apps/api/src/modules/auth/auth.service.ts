import { randomUUID } from 'node:crypto';
import {
  BUSINESS_ERROR_MESSAGES,
  type LoginRequest,
  type RegisterRequest,
  type User,
} from '@courtbook/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { UsersService } from '../users/users.service';
import { hashPassword, verifyPassword } from './passwords';
import { accountDisabled, SessionsService, type SessionTokens } from './sessions.service';

@Injectable()
export class AuthService {
  // The hash of a password nobody knows, see login()
  private readonly unknownUserHash = hashPassword(randomUUID());

  constructor(
    private readonly users: UsersService,
    private readonly sessions: SessionsService,
  ) {}

  /** Creates the account and signs in. */
  async register(
    { password, ...profile }: RegisterRequest,
    previousRefreshToken: unknown,
  ): Promise<{ user: User; tokens: SessionTokens }> {
    const user = await this.users.create({
      ...profile,
      passwordHash: await hashPassword(password),
    });
    return { user, tokens: await this.sessions.start(user.id, previousRefreshToken) };
  }

  async login(
    { email, password }: LoginRequest,
    previousRefreshToken: unknown,
  ): Promise<{ user: User; tokens: SessionTokens }> {
    const account = await this.users.findCredentials(email);

    // Also hash when the email is unknown. A faster answer would reveal which emails exist.
    const passwordHash = account?.passwordHash ?? (await this.unknownUserHash);
    const isCorrect = await verifyPassword(passwordHash, password);

    if (!account || !isCorrect) {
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
}
