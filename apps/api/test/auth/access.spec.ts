import type { User } from '@courtbook/shared';
import { Controller, Get, Param } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { CurrentUser, Public, Roles } from '../../src/modules/auth/auth.decorators';
import { foundOrThrow } from '../../src/modules/auth/ownership';
import { createTestApp, testEnv } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import { createUser, get, login, valueOf, type Container, type TestApp } from './helpers';

/** Stands in for the modules that will use the guard and the decorators. */
@Controller('probe')
class ProbeController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('unmarked')
  unmarked() {
    return {};
  }

  @Get('open')
  @Public()
  open() {
    return {};
  }

  @Get('open-with-user')
  @Public()
  openWithUser(@CurrentUser() user: User) {
    return user;
  }

  @Get('customer')
  @Roles('CUSTOMER')
  customer(@CurrentUser() user: User) {
    return user;
  }

  @Get('staff')
  @Roles('OWNER', 'ADMIN')
  staff() {
    return {};
  }

  @Get('venues/:id')
  @Roles('OWNER')
  async venue(@Param('id') id: string, @CurrentUser() user: User) {
    return foundOrThrow(
      await this.prisma.venue.findFirst({
        where: { id, ownerId: user.id },
        select: { name: true },
      }),
    );
  }
}

@Controller('admin-probe')
@Roles('ADMIN')
class AdminProbeController {
  @Get()
  read() {
    return {};
  }

  @Get('marked-public')
  @Public()
  markedPublic() {
    return {};
  }
}

let container: Container;
let app: TestApp;
let prisma: PrismaService;
const access: Record<'customer' | 'ownerA' | 'ownerB' | 'admin', string> = {
  customer: '',
  ownerA: '',
  ownerB: '',
  admin: '',
};
let customerId: string;
let venueOfB: string;

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri(), {
    controllers: [ProbeController, AdminProbeController],
  });
  prisma = app.get(PrismaService);

  customerId = (await createUser(app, 'customer@example.test')).id;
  await createUser(app, 'owner-a@example.test', 'OWNER');
  const ownerB = await createUser(app, 'owner-b@example.test', 'OWNER');
  await createUser(app, 'admin@example.test', 'ADMIN');
  access.customer = (await login(app, 'customer@example.test')).access;
  access.ownerA = (await login(app, 'owner-a@example.test')).access;
  access.ownerB = (await login(app, 'owner-b@example.test')).access;
  access.admin = (await login(app, 'admin@example.test')).access;

  const venue = await prisma.venue.create({
    data: {
      ownerId: ownerB.id,
      name: 'Venue of B',
      slug: 'venue-of-b',
      address: '1 Test Street',
      district: 'Test District',
      city: 'Test City',
      phone: '0900000000',
      openMinute: 360,
      closeMinute: 1320,
    },
  });
  venueOfB = venue.id;
}, 180_000);

afterAll(async () => {
  await app?.close();
  await container?.stop();
});

describe('routes', () => {
  it('need a login unless they are marked as public', async () => {
    const response = await get(app, 'probe/unmarked').expect(401);

    expect(response.body).toEqual({
      code: 'UNAUTHORIZED',
      message: expect.any(String),
      details: {},
      requestId: response.headers['x-request-id'],
    });
    await get(app, 'probe/unmarked', access.customer).expect(200);
    await get(app, 'auth/me').expect(401);
  });

  it.each(['probe/open', 'health', 'docs', 'docs-json'])('%s is public', async (path) => {
    await request(app.getHttpServer()).get(`/api/v1/${path}`).expect(200);
  });

  it('stay closed when @Public and @Roles are mixed', async () => {
    await get(app, 'admin-probe/marked-public').expect(401);
    await get(app, 'admin-probe/marked-public', access.customer).expect(403);
  });

  it('fail when a public route asks for the current user', async () => {
    await get(app, 'probe/open-with-user', access.customer).expect(500);
  });

  it('get the current user without the password hash, and are not cached', async () => {
    const response = await get(app, 'probe/customer', access.customer).expect(200);

    expect(response.body).toEqual({
      id: customerId,
      email: 'customer@example.test',
      fullName: expect.any(String),
      phone: '0900000000',
      role: 'CUSTOMER',
    });
    expect(response.headers['cache-control']).toBe('no-store');
  });
});

describe('roles', () => {
  it.each([
    ['customer', 'probe/customer', 200],
    ['ownerA', 'probe/customer', 403],
    ['admin', 'probe/customer', 403],
    ['customer', 'probe/staff', 403],
    ['ownerA', 'probe/staff', 200],
    ['admin', 'probe/staff', 200],
    ['customer', 'admin-probe', 403],
    ['ownerA', 'admin-probe', 403],
    ['admin', 'admin-probe', 200],
  ] as const)('%s on %s gets %i', async (who, path, status) => {
    const response = await get(app, path, access[who]).expect(status);

    if (status === 403) expect(response.body.code).toBe('FORBIDDEN');
  });
});

describe('ownership', () => {
  it('hides the venue of owner B from owner A as if it did not exist', async () => {
    await get(app, `probe/venues/${venueOfB}`, access.ownerB).expect(200);

    const foreign = await get(app, `probe/venues/${venueOfB}`, access.ownerA).expect(404);
    const missing = await get(
      app,
      'probe/venues/11111111-1111-4111-8111-111111111111',
      access.ownerA,
    ).expect(404);

    expect({ ...foreign.body, requestId: '' }).toEqual({ ...missing.body, requestId: '' });
    expect(foreign.body.code).toBe('NOT_FOUND');
  });
});

describe('access token', () => {
  const jwt = new JwtService();
  const claims = () => ({ sub: customerId });
  const me = (token: string) => get(app, 'auth/me', `access_token=${token}`);

  it('is accepted when signed with the right secret', async () => {
    // Shows that the failures below come from the token and not from the test
    const token = jwt.sign(claims(), { secret: testEnv.JWT_ACCESS_SECRET, expiresIn: 60 });

    await me(token).expect(200);
  });

  it('lasts 15 minutes and holds no personal data', () => {
    const token = jwt.decode<Record<string, number>>(valueOf(access.customer));

    expect(token).toEqual({ sub: customerId, iat: expect.any(Number), exp: token.iat! + 900 });
  });

  it('is refused when forged, expired or of the wrong kind', async () => {
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const exp = Math.floor(Date.now() / 1000) + 60;
    const valid = valueOf(access.customer).split('.');
    const { refresh } = await login(app, 'customer@example.test');

    const tokens = {
      garbage: 'garbage',
      object: 'j:{"sub":"x"}',
      expired: jwt.sign(claims(), { secret: testEnv.JWT_ACCESS_SECRET, expiresIn: -1 }),
      wrongSecret: jwt.sign(claims(), { secret: 'another-secret-0123456789-abcdefgh' }),
      algNone: `${encode({ alg: 'none', typ: 'JWT' })}.${encode({ ...claims(), exp })}.`,
      otherAlgorithm: jwt.sign(claims(), {
        secret: testEnv.JWT_ACCESS_SECRET,
        algorithm: 'HS512',
      }),
      changedPayload: [valid[0], encode({ sub: customerId, exp }), valid[2]].join('.'),
      refreshToken: valueOf(refresh),
    };
    for (const [name, token] of Object.entries(tokens)) {
      const { status, body } = await me(token);
      expect({ name, status, code: body.code }).toEqual({
        name,
        status: 401,
        code: 'UNAUTHORIZED',
      });
    }
  });

  it('is not read from the Authorization header', async () => {
    await get(app, 'auth/me')
      .set('Authorization', `Bearer ${valueOf(access.customer)}`)
      .expect(401);
  });

  it('stops working at once when the account is locked or deleted', async () => {
    const { id } = await createUser(app, 'leaving@example.test');
    const { access: cookie } = await login(app, 'leaving@example.test');
    await get(app, 'auth/me', cookie).expect(200);

    await prisma.user.update({ where: { id }, data: { isActive: false } });
    const locked = await get(app, 'auth/me', cookie).expect(403);
    expect(locked.body.code).toBe('ACCOUNT_DISABLED');

    await prisma.user.delete({ where: { id } });
    await get(app, 'auth/me', cookie).expect(401);
  });

  it('follows a role change at once', async () => {
    const { id } = await createUser(app, 'promoted@example.test');
    const { access: cookie } = await login(app, 'promoted@example.test');
    await get(app, 'probe/staff', cookie).expect(403);

    await prisma.user.update({ where: { id }, data: { role: 'OWNER' } });

    await get(app, 'probe/staff', cookie).expect(200);
  });
});

describe('Swagger', () => {
  it('describes the auth routes, their bodies and the cookies', async () => {
    const { body } = await request(app.getHttpServer()).get('/api/v1/docs-json').expect(200);

    expect(body.components.securitySchemes).toMatchObject({
      cookie: { type: 'apiKey', in: 'cookie', name: 'access_token' },
      refresh: { type: 'apiKey', in: 'cookie', name: 'refresh_token' },
    });
    expect(body.paths['/api/v1/auth/me'].get.security).toEqual([{ cookie: [] }]);
    expect(body.paths['/api/v1/admin-probe'].get.security).toEqual([{ cookie: [] }]);
    const register = JSON.stringify(body.paths['/api/v1/auth/register'].post.requestBody);
    expect(register).toContain('fullName');
    expect(register).not.toContain('ADMIN');
  });
});
