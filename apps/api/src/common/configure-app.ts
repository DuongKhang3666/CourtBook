import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import type { Express } from 'express';
import { ENV, type Env } from './config/env';
import { AllExceptionsFilter } from './errors/all-exceptions.filter';
import { liveness } from './health/liveness';
import { checkOrigin } from './http/check-origin';
import { redirectToWeb } from './http/redirect-to-web';
import { requestId } from './http/request-id';
import { securityHeaders } from './http/security-headers';

export const API_PREFIX = 'api/v1';

/** Setup shared by main.ts and the tests, so tests exercise the same HTTP behaviour. */
export function configureApp(app: INestApplication) {
  const env = app.get<Env>(ENV);

  // `request.ip` is read this many entries from the right of X-Forwarded-For. Entries further
  // left are written by the client and ignored. 0 means the header is not trusted at all.
  const express = app.getHttpAdapter().getInstance() as Express;
  express.set('trust proxy', env.TRUST_PROXY_HOPS);
  express.disable('x-powered-by'); // no need to say what the server runs

  // Order matters: the id comes first so that a rejected request has one too
  app.use(requestId);
  app.use(securityHeaders);
  app.use(checkOrigin(env.WEB_ORIGIN));
  app.use(cookieParser());
  app.use(redirectToWeb(env.WEB_ORIGIN));
  app.use(`/${API_PREFIX}/health/live`, liveness);
  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();

  const config = new DocumentBuilder()
    .setTitle('CourtBook API')
    .setDescription(
      `"Try it out" for POST, PUT, PATCH and DELETE works only when this page is opened through ` +
        `the web app (${new URL(env.WEB_ORIGIN).origin}/${API_PREFIX}/docs): the API checks Origin.`,
    )
    .setVersion('1')
    // For @ApiCookieAuth(). The browser sends the cookies by itself after a login on that page.
    .addCookieAuth('access_token')
    .addCookieAuth('refresh_token', undefined, 'refresh')
    .build();
  // Under the API prefix so it is also reachable through the web app's /api rewrite
  SwaggerModule.setup(`${API_PREFIX}/docs`, app, () => SwaggerModule.createDocument(app, config));
}
