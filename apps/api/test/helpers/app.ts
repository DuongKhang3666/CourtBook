import type { INestApplication, ModuleMetadata } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/common/configure-app';

/** Fake values only: tests never read .env and need no real secret. */
export const testEnv = {
  JWT_ACCESS_SECRET: 'test-access-secret-0123456789-abcdef',
  JWT_REFRESH_SECRET: 'test-refresh-secret-0123456789-abcdef',
  WEB_ORIGIN: 'http://localhost:3000',
  API_URL: 'http://localhost:4000',
};

type TestAppOptions = Pick<ModuleMetadata, 'controllers' | 'providers'> & {
  /** Extra variables, for example `{ RATE_LIMIT_ENABLED: 'true' }`. */
  env?: Record<string, string>;
};

/** Boots the whole application against the given database. Close it with `app.close()`. */
export async function createTestApp(
  databaseUrl: string,
  { env, controllers, providers }: TestAppOptions = {},
): Promise<INestApplication<App>> {
  Object.assign(process.env, testEnv, {
    DATABASE_URL: databaseUrl,
    // Set on every call, so that one test cannot leak its settings into the next
    TRUST_PROXY_HOPS: '0',
    RATE_LIMIT_ENABLED: 'false',
    SCHEDULER_ENABLED: 'false',
    ...env,
  });
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
    controllers,
    providers,
  }).compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>({ logger: false });
  configureApp(app);
  await app.init();
  return app;
}

/** A client that behaves like the web app: it sends the right `Origin` with every request. */
export function testClient(app: INestApplication<App>) {
  return request.agent(app.getHttpServer()).set('Origin', testEnv.WEB_ORIGIN);
}

/**
 * The `Cookie` header that sends back every cookie a response has set.
 * Needed because supertest never returns `Secure` cookies over plain http.
 * Usage: `client.get(url).set('Cookie', cookieHeader(loginResponse))`
 */
export function cookieHeader(response: request.Response): string {
  const cookies = ([] as string[]).concat(response.headers['set-cookie'] ?? []);
  return cookies.map((cookie) => cookie.split(';')[0]).join('; ');
}
