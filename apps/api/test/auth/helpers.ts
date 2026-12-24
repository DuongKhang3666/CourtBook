import type { INestApplication } from '@nestjs/common';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { Response } from 'supertest';
import type { App } from 'supertest/types';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import type { UserRole } from '../../src/generated/prisma/client';
import { hashPassword } from '../../src/modules/auth/passwords';
import { testClient } from '../helpers/app';

export type TestApp = INestApplication<App>;
export type Container = StartedPostgreSqlContainer;

export const PASSWORD = 'mật khẩu 123';

export const profile = (email: string) => ({
  email,
  password: PASSWORD,
  fullName: 'Người Dùng Thử',
  phone: '0900000000',
  role: 'CUSTOMER',
});

/** Straight to the database, because ADMIN accounts cannot be registered. */
export async function createUser(app: TestApp, email: string, role: UserRole = 'CUSTOMER') {
  return app.get(PrismaService).user.create({
    data: {
      email,
      passwordHash: await hashPassword(PASSWORD),
      fullName: 'Người Dùng Thử',
      phone: '0900000000',
      role,
    },
  });
}

export const post = (app: TestApp, path: string, cookie = '') =>
  testClient(app).post(`/api/v1/auth/${path}`).set('Cookie', cookie);

export const get = (app: TestApp, path: string, cookie = '') =>
  testClient(app).get(`/api/v1/${path}`).set('Cookie', cookie);

export async function login(app: TestApp, email: string) {
  return cookiesOf(await post(app, 'login').send({ email, password: PASSWORD }).expect(200));
}

export function setCookies(response: Response): string[] {
  return ([] as string[]).concat(response.headers['set-cookie'] ?? []);
}

/** The two cookies of a response, each ready to be sent back in a `Cookie` header. */
export function cookiesOf(response: Response) {
  const find = (name: string) => {
    const cookie = setCookies(response).find((line) => line.startsWith(`${name}=`));
    if (!cookie) throw new Error(`The response did not set ${name}`);
    return cookie.split(';')[0]!;
  };
  return { access: find('access_token'), refresh: find('refresh_token') };
}

export const valueOf = (cookie: string) => cookie.slice(cookie.indexOf('=') + 1);
