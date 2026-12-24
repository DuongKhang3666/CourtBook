import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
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

/** Boots the whole application against the given database. Close it with `app.close()`. */
export async function createTestApp(databaseUrl: string): Promise<INestApplication<App>> {
  Object.assign(process.env, testEnv, { DATABASE_URL: databaseUrl });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>({ logger: false });
  configureApp(app);
  await app.init();
  return app;
}
