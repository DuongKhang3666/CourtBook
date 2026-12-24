import type { UserRole } from '@courtbook/shared';
import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { UsersService } from '../users/users.service';
import { ACCESS_COOKIE, readCookie } from './auth.cookies';
import { IS_PUBLIC, ROLES, type AuthenticatedRequest } from './auth.decorators';
import { accountDisabled } from './sessions.service';
import { TokensService } from './tokens.service';

/**
 * Runs before every route (registered as APP_GUARD in AuthModule). A route that nobody marked
 * needs a login, so a forgotten decorator closes a route instead of opening it.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokensService,
    private readonly users: UsersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // The method is looked at first, then the controller
    const targets = [context.getHandler(), context.getClass()];
    const roles = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES, targets);
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC, targets);
    if (isPublic && !roles) return true;

    const http = context.switchToHttp();
    const request = http.getRequest<AuthenticatedRequest>();

    const userId = await this.tokens.verifyAccess(readCookie(request, ACCESS_COOKIE));
    if (!userId) throw new UnauthorizedException();

    // One lookup by primary key per request, so that a locked account or a changed role takes
    // effect at once instead of when the token expires
    const account = await this.users.findAccount(userId);
    if (!account) throw new UnauthorizedException();
    if (!account.isActive) throw accountDisabled();
    if (roles && !roles.includes(account.user.role)) throw new ForbiddenException();

    request.user = account.user;
    // The answer is personal: no browser or proxy may keep a copy
    http.getResponse<Response>().setHeader('Cache-Control', 'no-store');
    return true;
  }
}
