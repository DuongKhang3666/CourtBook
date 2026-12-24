import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { createTestApp, testEnv } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import {
  cookiesOf,
  createUser,
  get,
  login,
  PASSWORD,
  post,
  profile,
  setCookies,
  valueOf,
  type Container,
  type TestApp,
} from './helpers';

let container: Container;
let app: TestApp;
let prisma: PrismaService;
let userId: string;
let email: string;
let sequence = 0;

beforeAll(async () => {
  container = await startPostgres();
  app = await createTestApp(container.getConnectionUri());
  prisma = app.get(PrismaService);
}, 180_000);

afterAll(async () => {
  await app?.close();
  await container?.stop();
});

beforeEach(async () => {
  email = `session-${++sequence}@example.test`;
  userId = (await createUser(app, email)).id;
});

const refresh = (cookie: string) => post(app, 'refresh', cookie);
const usableTokens = () => prisma.refreshToken.count({ where: { userId, revokedAt: null } });

const expectCleared = (lines: string[]) => {
  // Same path and flags as when they were set, or the browser keeps the cookies
  expect(lines).toEqual([
    expect.stringMatching(
      /^access_token=; Path=\/; Expires=Thu, 01 Jan 1970 [^;]+; HttpOnly; Secure; SameSite=Lax$/,
    ),
    expect.stringMatching(
      /^refresh_token=; Path=\/api\/v1\/auth; Expires=Thu, 01 Jan 1970 [^;]+; HttpOnly; Secure; SameSite=Lax$/,
    ),
  ]);
};

describe('refresh', () => {
  it('replaces both tokens', async () => {
    const first = await login(app, email);
    const response = await refresh(first.refresh).expect(200);
    const second = cookiesOf(response);

    expect(response.body.user).toMatchObject({ id: userId, email });
    expect(response.text).not.toMatch(/argon2|password|token/i);
    expect(second.refresh).not.toBe(first.refresh);
    await get(app, 'auth/me', second.access).expect(200);
    await refresh(second.refresh).expect(200);
    expect(await usableTokens()).toBe(1);
  });

  it('stores only a hash of the token', async () => {
    const { refresh: cookie } = await login(app, email);

    const [row] = await prisma.refreshToken.findMany({ where: { userId } });

    expect(row!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(valueOf(cookie));
  });

  it('keeps the end of the session 7 days after login', async () => {
    const { refresh: cookie } = await login(app, email);
    const [first] = await prisma.refreshToken.findMany({ where: { userId } });

    const response = await refresh(cookie).expect(200);

    const last = await prisma.refreshToken.findFirstOrThrow({ where: { userId, revokedAt: null } });
    expect(last.expiresAt).toEqual(first!.expiresAt);
    const claims = new JwtService().decode<{ exp: number }>(valueOf(cookiesOf(response).refresh));
    expect(claims.exp).toBe(Math.floor(first!.expiresAt.getTime() / 1000));
  });

  it('ends the whole session when an old token is used again, but not other devices', async () => {
    const phone = await login(app, email);
    const stolen = await login(app, email);
    const current = cookiesOf(await refresh(stolen.refresh).expect(200));

    const replay = await refresh(stolen.refresh).expect(401);

    expect(replay.body.code).toBe('UNAUTHORIZED');
    expectCleared(setCookies(replay));
    // Proves the revocation was saved although the request failed
    await refresh(current.refresh).expect(401);
    await refresh(phone.refresh).expect(200);
  });

  it('lets one of several simultaneous requests win and never makes two branches', async () => {
    const { refresh: cookie } = await login(app, email);

    const responses = await Promise.all(Array.from({ length: 8 }, () => refresh(cookie)));

    expect(responses.map((response) => response.status).sort()).toEqual([
      200,
      ...Array<number>(7).fill(401),
    ]);
    // The login token and one successor. The losers used an old token, so the session has ended.
    expect(await prisma.refreshToken.count({ where: { userId } })).toBe(2);
    expect(await usableTokens()).toBe(0);
  });

  // Either order is fine, but the token being issued must not escape the revocation
  it.each(['a replayed old token', 'a logout'])(
    'leaves no usable token when %s meets a valid refresh',
    async (rival) => {
      for (let round = 0; round < 25; round++) {
        const old = await login(app, email);
        const current = cookiesOf(await refresh(old.refresh).expect(200));

        await Promise.all([
          refresh(current.refresh),
          rival === 'a logout' ? post(app, 'logout', current.refresh) : refresh(old.refresh),
        ]);

        expect(await usableTokens()).toBe(0);
      }
    },
    60_000,
  );

  it('refuses a locked account and ends the session', async () => {
    const { refresh: cookie } = await login(app, email);
    await prisma.user.update({ where: { id: userId }, data: { isActive: false } });

    const response = await refresh(cookie).expect(403);

    expect(response.body.code).toBe('ACCOUNT_DISABLED');
    expectCleared(setCookies(response));
    expect(await usableTokens()).toBe(0);
  });

  it('refuses a missing, forged, expired or unknown token', async () => {
    const { access } = await login(app, email);
    const jwt = new JwtService();
    const sign = (secret: string, expiresIn: number) =>
      jwt.sign({ sub: userId }, { secret, expiresIn });

    const cookies = [
      '',
      'refresh_token=garbage',
      'refresh_token=j:{"a":1}', // cookie-parser turns this into an object
      `refresh_token=${sign('another-secret-0123456789-abcdefgh', 60)}`,
      `refresh_token=${sign(testEnv.JWT_REFRESH_SECRET, -1)}`,
      `refresh_token=${sign(testEnv.JWT_REFRESH_SECRET, 60)}`, // well signed, but never issued
      `refresh_token=${valueOf(access)}`,
    ];
    for (const cookie of cookies) {
      const response = await refresh(cookie).expect(401);
      expect(response.body.code).toBe('UNAUTHORIZED');
    }
    expect(await usableTokens()).toBe(1);
  });

  it('keeps the cookies when the failure is only temporary', async () => {
    const { refresh: cookie } = await login(app, email);
    jest.spyOn(prisma, '$transaction').mockRejectedValueOnce(new Error('database is down'));

    const response = await refresh(cookie).expect(500);

    expect(setCookies(response)).toEqual([]);
    await refresh(cookie).expect(200);
  });
});

describe('login', () => {
  it('removes expired tokens of the same user', async () => {
    await login(app, email);
    await prisma.refreshToken.updateMany({ where: { userId }, data: { expiresAt: new Date(0) } });

    await login(app, email);

    expect(await prisma.refreshToken.count({ where: { userId } })).toBe(1);
  });
});

describe('signing in on a browser that already has a session', () => {
  const signIn = (cookie: string, as = email, password = PASSWORD) =>
    post(app, 'login', cookie).send({ email: as, password });

  let other: string;

  beforeEach(async () => {
    other = `other-${sequence}@example.test`;
    await createUser(app, other);
  });

  it('ends that session, but not the ones on other devices', async () => {
    const phone = await login(app, email);
    const old = await login(app, email);

    const next = cookiesOf(await signIn(old.refresh).expect(200));

    await refresh(old.refresh).expect(401);
    await refresh(next.refresh).expect(200);
    await refresh(phone.refresh).expect(200);
  });

  it('ends it when signing in to another account', async () => {
    const old = await login(app, email);

    const next = cookiesOf(await signIn(old.refresh, other).expect(200));

    expect(await usableTokens()).toBe(0);
    await refresh(next.refresh).expect(200);
  });

  it('ends it when registering a new account', async () => {
    const old = await login(app, email);

    const response = await post(app, 'register', old.refresh)
      .send(profile(`new-${sequence}@example.test`))
      .expect(201);

    expect(await usableTokens()).toBe(0);
    await refresh(cookiesOf(response).refresh).expect(200);
  });

  it('keeps it when signing in or registering fails', async () => {
    const old = await login(app, email);
    await prisma.user.update({ where: { email: other }, data: { isActive: false } });

    await signIn(old.refresh, email, 'wrong').expect(401);
    await signIn(old.refresh, other).expect(403);
    await signIn(old.refresh, 'not an email').expect(400);
    await post(app, 'register', old.refresh).send(profile(email)).expect(409);

    await refresh(old.refresh).expect(200);
  });

  it('succeeds when the old cookie is forged, expired, unknown or revoked', async () => {
    const revoked = await login(app, email);
    await post(app, 'logout', revoked.refresh).expect(204);
    const sign = (secret: string, expiresIn: number) =>
      `refresh_token=${new JwtService().sign({ sub: userId }, { secret, expiresIn })}`;

    const cookies = [
      'refresh_token=garbage',
      'refresh_token=j:{"a":1}',
      sign('another-secret-0123456789-abcdefgh', 60),
      sign(testEnv.JWT_REFRESH_SECRET, -1),
      sign(testEnv.JWT_REFRESH_SECRET, 60),
      revoked.refresh,
    ];
    for (const cookie of cookies) {
      const next = cookiesOf(await signIn(cookie).expect(200));
      await refresh(next.refresh).expect(200);
    }
  });

  it('ends it even when the cookie sent is an already rotated token', async () => {
    const old = await login(app, email);
    const current = cookiesOf(await refresh(old.refresh).expect(200));

    await signIn(old.refresh, other).expect(200);

    await refresh(current.refresh).expect(401);
  });

  it('works for simultaneous sign-ins with the same old cookie', async () => {
    const old = await login(app, email);

    const responses = await Promise.all(Array.from({ length: 6 }, () => signIn(old.refresh)));

    expect(responses.map((response) => response.status)).toEqual(Array<number>(6).fill(200));
    expect(await usableTokens()).toBe(6);
    await refresh(old.refresh).expect(401);
  });

  it('does not deadlock when two browsers swap accounts', async () => {
    for (let round = 0; round < 25; round++) {
      const mine = await login(app, email);
      const theirs = await login(app, other);

      const responses = await Promise.all([
        signIn(mine.refresh, other),
        signIn(theirs.refresh, email),
      ]);

      expect(responses.map((response) => response.status)).toEqual([200, 200]);
      await refresh(mine.refresh).expect(401);
      await refresh(theirs.refresh).expect(401);
    }
  }, 60_000);

  it('leaves nothing usable of the old session when a refresh runs at the same time', async () => {
    for (let round = 0; round < 25; round++) {
      const old = await login(app, email);

      await Promise.all([refresh(old.refresh), signIn(old.refresh, other).expect(200)]);

      expect(await usableTokens()).toBe(0);
    }
  }, 60_000);
});

describe('logout', () => {
  it('ends this session only and clears the cookies', async () => {
    const phone = await login(app, email);
    const laptop = await login(app, email);

    // Only the refresh cookie is sent, as happens after the access token has expired
    const response = await post(app, 'logout', laptop.refresh).expect(204);

    expectCleared(setCookies(response));
    await refresh(laptop.refresh).expect(401);
    await refresh(phone.refresh).expect(200);
  });

  it('succeeds again and again, and without any session', async () => {
    const { refresh: cookie } = await login(app, email);

    for (const sent of [cookie, cookie, '', 'refresh_token=garbage']) {
      expectCleared(setCookies(await post(app, 'logout', sent).expect(204)));
    }
  });
});
