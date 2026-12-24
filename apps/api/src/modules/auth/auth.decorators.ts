import type { User, UserRole } from '@courtbook/shared';
import {
  applyDecorators,
  createParamDecorator,
  SetMetadata,
  type ExecutionContext,
} from '@nestjs/common';
import { ApiCookieAuth } from '@nestjs/swagger';
import type { Request } from 'express';

export const IS_PUBLIC = 'auth:isPublic';
export const ROLES = 'auth:roles';

export type AuthenticatedRequest = Request & { user?: User };

/**
 * Opens a route, or a whole controller, to everyone. Without it a route needs a login.
 * It has no effect together with `@Roles`, which always wins.
 */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/**
 * Lets only these roles in, others get 403. On a method it replaces the roles of the controller.
 * A role says nothing about ownership: see ownership.ts for "this owner's own venue".
 */
export const Roles = (...roles: [UserRole, ...UserRole[]]) =>
  applyDecorators(SetMetadata(ROLES, roles), ApiCookieAuth());

/**
 * The signed-in user: `@CurrentUser() user: User`.
 *
 * Throws on a public route, where there is no user. Returning undefined would be dangerous:
 * Prisma ignores undefined in `where: { ownerId: undefined }` and would return everyone's rows.
 */
export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const { user } = context.switchToHttp().getRequest<AuthenticatedRequest>();
  if (!user) throw new Error('@CurrentUser() was used on a @Public() route');
  return user;
});
