import type { INestApplication } from '@nestjs/common';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { App } from 'supertest/types';
import { createUser, login } from '../auth/helpers';
import { createTestApp, testClient } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';

// Asks every route the application really has who may use it, and compares with section 7 of the
// spec. New routes are covered by themselves: a forgotten `@Roles` or a wrong `@Public` fails here.

/** The public rows of section 7, plus health and Swagger. They need not all exist yet. */
const PUBLIC_ROUTES = new Set([
  'post /api/v1/auth/register',
  'post /api/v1/auth/login',
  'post /api/v1/auth/refresh',
  'post /api/v1/auth/logout',
  'get /api/v1/venues',
  'get /api/v1/venues/districts',
  'get /api/v1/venues/:slug',
  'get /api/v1/venues/:id/availability',
  'post /api/v1/bookings/quote',
  'get /api/v1/payments/vnpay/ipn',
  'get /api/v1/payments/vnpay/return',
  'get /api/v1/health',
]);
const isPublic = (route: string) =>
  PUBLIC_ROUTES.has(route) || /^get \/api\/v1\/docs(\/|-json|-yaml|$)/.test(route);

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
type RouterLayer = { route?: { path: string; methods: Partial<Record<Method, boolean>> } };

let container: StartedPostgreSqlContainer;
let app: INestApplication<App>;
let customer: string;
let owner: string;
let routes: string[];

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri());
  await createUser(app, 'customer@example.test');
  await createUser(app, 'owner@example.test', 'OWNER');
  customer = (await login(app, 'customer@example.test')).access;
  owner = (await login(app, 'owner@example.test')).access;

  const express = app.getHttpAdapter().getInstance() as { router: { stack: RouterLayer[] } };
  routes = express.router.stack.flatMap(({ route }) =>
    route ? Object.keys(route.methods).map((method) => `${method} ${route.path}`) : [],
  );
}, 180_000);

afterAll(async () => {
  await app?.close();
  await container?.stop();
});

/** Guards run before the input is checked, so an id that does not exist and no body are enough. */
async function statusOf(route: string, cookie = '') {
  const [method, path] = route.split(' ') as [Method, string];
  const url = path.replace(/:\w+/g, '00000000-0000-4000-8000-000000000000');
  return (await testClient(app)[method](url).set('Cookie', cookie)).status;
}

async function routesWhere(under: string, cookie: string, isWrong: (status: number) => boolean) {
  const wrong: string[] = [];
  for (const route of routes.filter((candidate) => candidate.includes(under))) {
    const status = await statusOf(route, cookie);
    if (isWrong(status)) wrong.push(`${route} answers ${status}`);
  }
  return wrong;
}

it('finds the routes', () => {
  expect(routes).toEqual(expect.arrayContaining(['get /api/v1/auth/me', 'get /api/v1/docs']));
});

it('needs a login everywhere except on the public routes of the spec', async () => {
  const open: string[] = [];
  for (const route of routes) if ((await statusOf(route)) !== 401) open.push(route);
  // Without a cookie, refresh is 401 for its own reasons although the route is public
  expect(open.filter((route) => !isPublic(route))).toEqual([]);
});

it('lets only owners into /owner and only admins into /admin', async () => {
  const notForbidden = (status: number) => status !== 403;
  expect(await routesWhere('/api/v1/owner/', customer, notForbidden)).toEqual([]);
  expect(await routesWhere('/api/v1/admin/', customer, notForbidden)).toEqual([]);
  expect(await routesWhere('/api/v1/admin/', owner, notForbidden)).toEqual([]);
});
