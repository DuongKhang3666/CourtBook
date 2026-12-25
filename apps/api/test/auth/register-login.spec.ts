import { authResponseSchema } from '@courtbook/shared';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { UsersService } from '../../src/modules/users/users.service';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import {
  cookiesOf,
  createUser,
  get,
  PASSWORD,
  post,
  profile,
  setCookies,
  type Container,
  type TestApp,
} from './helpers';

// The very object the app calls. `import * as` would give a copy, and a spy on it would see nothing.
const argon2 = jest.requireActual<typeof import('@node-rs/argon2')>('@node-rs/argon2');

let container: Container;
let app: TestApp;
let prisma: PrismaService;

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri());
  prisma = app.get(PrismaService);
}, 180_000);

afterAll(async () => {
  await app?.close();
  await container?.stop();
});

describe('register', () => {
  it.each(['CUSTOMER', 'OWNER'])('creates a %s and signs in', async (role) => {
    const email = `new-${role.toLowerCase()}@example.test`;
    const response = await post(app, 'register')
      .send({ ...profile(email), role })
      .expect(201);

    expect(authResponseSchema.strict().parse(response.body).user).toMatchObject({ email, role });
    const me = await get(app, 'auth/me', cookiesOf(response).access).expect(200);
    expect(me.body).toEqual(response.body);
  });

  it('stores the password as Argon2id with the OWASP settings', async () => {
    await post(app, 'register').send(profile('hash@example.test')).expect(201);

    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'hash@example.test' } });
    expect(user.passwordHash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });

  it('rejects ADMIN and creates nothing', async () => {
    const email = 'admin@example.test';
    const response = await post(app, 'register')
      .send({ ...profile(email), role: 'ADMIN' })
      .expect(400);

    expect(response.body.code).toBe('VALIDATION_ERROR');
    expect(response.body.details.fields).toEqual([{ path: 'role', message: expect.any(String) }]);
    expect(await prisma.user.count({ where: { email } })).toBe(0);
  });

  it('ignores fields that are not in the form', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const response = await post(app, 'register')
      .send({ ...profile('extra@example.test'), id, isActive: false, passwordHash: 'x' })
      .expect(201);

    expect(response.body.user.id).not.toBe(id);
    await post(app, 'login').send({ email: 'extra@example.test', password: PASSWORD }).expect(200);
  });

  it('treats an email in other letter case as the same account', async () => {
    await post(app, 'register').send(profile('Case@Example.test')).expect(201);

    const response = await post(app, 'register').send(profile('cASE@example.TEST')).expect(409);

    expect(response.body.code).toBe('EMAIL_TAKEN');
    expect(setCookies(response)).toEqual([]);
  });

  it('lets exactly one of several simultaneous sign-ups win', async () => {
    const email = 'race@example.test';
    const responses = await Promise.all(
      Array.from({ length: 8 }, () => post(app, 'register').send(profile(email))),
    );

    expect(responses.map((response) => response.status).sort()).toEqual([
      201,
      ...Array<number>(7).fill(409),
    ]);
    expect(await prisma.user.count({ where: { email } })).toBe(1);
  });
});

describe('login', () => {
  beforeAll(async () => {
    await createUser(app, 'user@example.test');
  });

  it('returns the user and nothing secret', async () => {
    const response = await post(app, 'login')
      .send({ email: ' USER@example.test ', password: PASSWORD })
      .expect(200);

    // strict() fails on any extra field, such as the password hash
    authResponseSchema
      .extend({ user: authResponseSchema.shape.user.strict() })
      .strict()
      .parse(response.body);
    expect(response.text).not.toMatch(/argon2|password|token/i);
  });

  it('sets cookies that scripts cannot read and that need https', async () => {
    const response = await post(app, 'login')
      .send({ email: 'user@example.test', password: PASSWORD })
      .expect(200);
    const [access, refresh] = setCookies(response);

    expect(access).toMatch(
      /^access_token=[\w.-]+; Max-Age=900; Path=\/; Expires=[^;]+; HttpOnly; Secure; SameSite=Lax$/,
    );
    expect(refresh).toMatch(
      /^refresh_token=[\w.-]+; Path=\/api\/v1\/auth; Expires=[^;]+; HttpOnly; Secure; SameSite=Lax$/,
    );
    const expires = Date.parse(/Expires=([^;]+)/.exec(refresh!)![1]!);
    const days = (expires - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThanOrEqual(7);
  });

  it('answers the same for a wrong password and an unknown email', async () => {
    const wrongPassword = await post(app, 'login')
      .send({ email: 'user@example.test', password: 'wrong' })
      .expect(401);
    const unknownEmail = await post(app, 'login')
      .send({ email: 'nobody@example.test', password: 'wrong' })
      .expect(401);

    expect(wrongPassword.body.code).toBe('INVALID_CREDENTIALS');
    expect({ ...unknownEmail.body, requestId: '' }).toEqual({
      ...wrongPassword.body,
      requestId: '',
    });
    expect(setCookies(wrongPassword)).toEqual([]);
  });

  // Compares the work and not the time: a measured time depends on how busy the machine is
  it('does the same slow work for an unknown email as for a wrong password', async () => {
    const workOf = async (email: string) => {
      const findCredentials = jest.spyOn(app.get(UsersService), 'findCredentials');
      const hash = jest.spyOn(argon2, 'hash');
      const realVerify = argon2.verify;
      let finished = 0;
      const verify = jest.spyOn(argon2, 'verify').mockImplementation(async (...args) => {
        const result = await realVerify(...args);
        finished++;
        return result;
      });

      try {
        await post(app, 'login').send({ email, password: 'wrong' }).expect(401);
        return {
          queries: findCredentials.mock.calls.length,
          hashes: hash.mock.calls.length,
          // The cost of a verification comes from the settings stored inside the hash
          verified: verify.mock.calls.map(([stored, password]) => ({
            settings: argon2.parseOptions(stored),
            password,
          })),
          // The answer must also wait for the verification
          finished,
        };
      } finally {
        jest.restoreAllMocks();
      }
    };

    const wrongPassword = await workOf('user@example.test');

    expect(wrongPassword).toEqual({
      queries: 1,
      hashes: 0,
      verified: [
        {
          settings: expect.objectContaining({ memoryCost: 19_456, timeCost: 2, parallelism: 1 }),
          password: 'wrong',
        },
      ],
      finished: 1,
    });
    expect(await workOf('nobody@example.test')).toEqual(wrongPassword);
  });

  it('accepts the same password typed with separate accent marks', async () => {
    await post(app, 'login')
      .send({ email: 'user@example.test', password: PASSWORD.normalize('NFD') })
      .expect(200);
  });

  it('tells only someone with the right password that the account is locked', async () => {
    const email = 'locked@example.test';
    const { id } = await createUser(app, email);
    await prisma.user.update({ where: { id }, data: { isActive: false } });

    const wrong = await post(app, 'login').send({ email, password: 'wrong' }).expect(401);
    const right = await post(app, 'login').send({ email, password: PASSWORD }).expect(403);

    expect(wrong.body.code).toBe('INVALID_CREDENTIALS');
    expect(right.body.code).toBe('ACCOUNT_DISABLED');
    expect(setCookies(right)).toEqual([]);
    expect(await prisma.refreshToken.count({ where: { userId: id } })).toBe(0);
  });
});

describe('rate limit', () => {
  let limited: TestApp;

  beforeAll(async () => {
    limited = await createTestApp(container.getConnectionUri(), {
      env: { RATE_LIMIT_ENABLED: 'true' },
    });
  });
  afterAll(() => limited?.close());

  it.each([
    ['login', 10],
    ['register', 10],
    ['refresh', 300],
  ])('answers 429 to %s after %i requests', async (path, limit) => {
    for (let attempt = 0; attempt < limit; attempt++) {
      expect((await post(limited, path).send({})).status).not.toBe(429);
    }

    const response = await post(limited, path).send({}).expect(429);

    expect(response.body.code).toBe('TOO_MANY_REQUESTS');
    // A limited refresh must not sign the user out
    expect(setCookies(response)).toEqual([]);
  });
});
