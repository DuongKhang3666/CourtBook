import {
  authResponseSchema,
  loginRequestSchema,
  registerRequestSchema,
  type AuthResponse,
  type LoginRequest,
  type RegisterRequest,
  type User,
} from '@courtbook/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { RateLimit } from '../../common/http/rate-limit';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe';
import { clearAuthCookies, readCookie, REFRESH_COOKIE, setAuthCookies } from './auth.cookies';
import { CurrentUser, Public } from './auth.decorators';
import { AuthService } from './auth.service';
import { SessionsService } from './sessions.service';

const SETS_COOKIES = 'Sets the access_token and refresh_token cookies';
const STARTS_SESSION = `${SETS_COOKIES}. Ends the session this browser had before, if any`;

// Limits are per IP address. Many people can share one (an office, a mobile network), so they
// leave room for that while still making it slow to guess passwords. An address can be faked by
// calling the API directly, so login-attempts.ts and password-queue.ts limit logins without it.
@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionsService,
  ) {}

  @Post('register')
  @Public()
  @RateLimit(10, 600)
  @ApiOperation({ summary: 'Create a CUSTOMER or OWNER account and sign in' })
  @ApiCreatedResponse({ standardSchema: authResponseSchema, description: STARTS_SESSION })
  @ApiConflictResponse({ description: 'EMAIL_TAKEN' })
  @ApiTooManyRequestsResponse({ description: 'More than 10 requests in 10 minutes' })
  async register(
    // `schema` is for Swagger, the pipe does the validation
    @Body({
      schema: registerRequestSchema,
      pipes: [new ZodValidationPipe(registerRequestSchema)],
    })
    body: RegisterRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthResponse> {
    const { user, tokens } = await this.auth.register(body, readCookie(request, REFRESH_COOKIE));
    setAuthCookies(response, tokens);
    return { user };
  }

  @Post('login')
  @Public()
  @HttpCode(HttpStatus.OK)
  @RateLimit(10, 300)
  @ApiOperation({ summary: 'Sign in' })
  @ApiOkResponse({ standardSchema: authResponseSchema, description: STARTS_SESSION })
  @ApiUnauthorizedResponse({ description: 'INVALID_CREDENTIALS, for an unknown email too' })
  @ApiForbiddenResponse({ description: 'ACCOUNT_DISABLED' })
  @ApiTooManyRequestsResponse({
    description: 'More than 10 requests, or 20 wrong passwords for one email, in 5 minutes',
  })
  async login(
    @Body({ schema: loginRequestSchema, pipes: [new ZodValidationPipe(loginRequestSchema)] })
    body: LoginRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthResponse> {
    const { user, tokens } = await this.auth.login(body, readCookie(request, REFRESH_COOKIE));
    setAuthCookies(response, tokens);
    return { user };
  }

  @Post('refresh')
  @Public() // the access token has usually expired by now
  @HttpCode(HttpStatus.OK)
  // Much wider than login: the web app calls this on every page load of a visitor who is not signed
  // in, and signed tokens cannot be guessed. It only stops floods.
  @RateLimit(300, 60)
  @ApiOperation({
    summary: 'Exchange the refresh_token cookie for new tokens',
    description:
      'Each refresh token works once. Sending an old one again ends the session, so clients must ' +
      'not call this twice at the same time.',
  })
  @ApiCookieAuth('refresh')
  @ApiOkResponse({ standardSchema: authResponseSchema, description: SETS_COOKIES })
  @ApiUnauthorizedResponse({ description: 'UNAUTHORIZED: sign in again' })
  @ApiForbiddenResponse({ description: 'ACCOUNT_DISABLED' })
  @ApiTooManyRequestsResponse({ description: 'More than 300 requests in 1 minute' })
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthResponse> {
    try {
      const { user, tokens } = await this.sessions.refresh(readCookie(request, REFRESH_COOKIE));
      setAuthCookies(response, tokens);
      return { user };
    } catch (error) {
      // The session is over. Any other error (database down) is temporary, so cookies stay.
      if (error instanceof HttpException) clearAuthCookies(response);
      throw error;
    }
  }

  @Post('logout')
  @Public() // must also work after the access token has expired
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'End this session. Other devices stay signed in' })
  @ApiCookieAuth('refresh')
  @ApiNoContentResponse({ description: 'Always, even when already signed out' })
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.sessions.end(readCookie(request, REFRESH_COOKIE));
    clearAuthCookies(response);
  }

  @Get('me')
  @ApiOperation({ summary: 'The signed-in user' })
  @ApiCookieAuth()
  @ApiOkResponse({ standardSchema: authResponseSchema })
  @ApiUnauthorizedResponse({ description: 'UNAUTHORIZED: call refresh, then try again' })
  @ApiForbiddenResponse({ description: 'ACCOUNT_DISABLED' })
  me(@CurrentUser() user: User): AuthResponse {
    return { user };
  }
}
