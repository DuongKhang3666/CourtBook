import type { Env } from '../../src/common/config/env';
import {
  LoginAttempts,
  MAX_EMAILS,
  MAX_FAILURES,
  WINDOW_MS,
} from '../../src/modules/auth/login-attempts';
import { MAX_PENDING, PasswordQueue } from '../../src/modules/auth/password-queue';
import * as passwords from '../../src/modules/auth/passwords';
import { UsersService } from '../../src/modules/users/users.service';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';
import {
  createUser,
  PASSWORD,
  post,
  profile,
  setCookies,
  type Container,
  type TestApp,
} from './helpers';

const env = { RATE_LIMIT_ENABLED: true } as Env;

describe('login over HTTP, with a new fake address in every request', () => {
  let container: Container;
  let app: TestApp;
  let email: string;
  let sequence = 0;
  let address = 0;

  beforeAll(async () => {
    container = await startPostgres();
    app = await createTestApp(container.getConnectionUri(), {
      env: { RATE_LIMIT_ENABLED: 'true', TRUST_PROXY_HOPS: '1' },
    });
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await container?.stop();
  });

  beforeEach(async () => {
    email = `target-${++sequence}@example.test`;
    await createUser(app, email);
  });

  afterEach(() => jest.restoreAllMocks());

  const fakeAddress = () => `10.0.${Math.floor(++address / 250)}.${address % 250}`;

  const signIn = (as: string, password: string) =>
    post(app, 'login').set('X-Forwarded-For', fakeAddress()).send({ email: as, password });

  async function fail(times: number, as = email) {
    for (let attempt = 0; attempt < times; attempt++) await signIn(as, 'wrong').expect(401);
  }

  it('stops guessing one email, before any query or hash', async () => {
    await fail(MAX_FAILURES);
    const query = jest.spyOn(app.get(UsersService), 'findCredentials');
    const hash = jest.spyOn(passwords, 'verifyPassword');

    const response = await signIn(email, 'wrong').expect(429);

    expect(response.body).toEqual({
      code: 'TOO_MANY_REQUESTS',
      message: expect.any(String),
      details: {},
      requestId: response.headers['x-request-id'],
    });
    expect(setCookies(response)).toEqual([]);
    await signIn(email, PASSWORD).expect(429);
    expect(query).not.toHaveBeenCalled();
    expect(hash).not.toHaveBeenCalled();
  });

  it('does not affect other emails', async () => {
    await fail(MAX_FAILURES);
    const other = `other-${sequence}@example.test`;
    await createUser(app, other);

    await signIn(other, PASSWORD).expect(200);
  });

  it('treats an unknown email exactly like a real one', async () => {
    const answers = async (as: string) => {
      const list: unknown[] = [];
      for (let attempt = 0; attempt <= MAX_FAILURES; attempt++) {
        const { status, body } = await signIn(as, 'wrong');
        list.push({ status, ...body, requestId: '' });
      }
      return list;
    };

    const unknown = await answers('nobody@example.test');

    expect(unknown).toEqual(await answers(email));
    expect(unknown.at(-1)).toMatchObject({ status: 429 });
  });

  it('counts other spellings of an email together', async () => {
    await fail(MAX_FAILURES / 2, email.toUpperCase());
    await fail(MAX_FAILURES / 2, `  ${email} `);

    await signIn(email, 'wrong').expect(429);
  });

  it('starts again after the right password, as on a shared demo account', async () => {
    for (let visitor = 0; visitor < 3; visitor++) {
      await fail(MAX_FAILURES - 1);
      await signIn(email, PASSWORD).expect(200);
    }
  });

  it('lets people with the right password in together after mistakes of others', async () => {
    await fail(MAX_FAILURES - MAX_PENDING);

    const responses = await Promise.all(
      Array.from({ length: MAX_PENDING }, () => signIn(email, PASSWORD)),
    );

    expect(responses.map((response) => response.status)).toEqual(
      Array<number>(MAX_PENDING).fill(200),
    );
  });

  it('cannot be passed by sending requests at the same time', async () => {
    await fail(MAX_FAILURES - 3);

    const responses = await Promise.all(
      Array.from({ length: MAX_PENDING }, () => signIn(email, 'wrong')),
    );

    expect(responses.filter((response) => response.status === 401)).toHaveLength(3);
    expect(responses.filter((response) => response.status === 429)).toHaveLength(MAX_PENDING - 3);
  });

  it.each(['login', 'register'] as const)(
    'refuses a flood of %s requests with ever new emails, then recovers',
    async (path) => {
      let release = () => {};
      const released = new Promise<void>((resolve) => (release = resolve));
      let running = 0;
      let mostRunning = 0;
      const slow = async <T>(result: T) => {
        mostRunning = Math.max(mostRunning, ++running);
        await released;
        running--;
        return result;
      };
      jest.spyOn(passwords, 'verifyPassword').mockImplementation(() => slow(false));
      jest.spyOn(passwords, 'hashPassword').mockImplementation(() => slow('not-a-real-hash'));

      let refused = 0;
      const flood = Array.from({ length: MAX_PENDING + 15 }, async (_, index) => {
        const { status } = await post(app, path)
          .set('X-Forwarded-For', fakeAddress())
          .send(profile(`flood-${path}-${index}@example.test`));
        // Everything that does not fit is refused while the first hash is still running
        if (status === 429 && ++refused === 15) release();
        return status;
      });
      const statuses = await Promise.all(flood);

      expect(statuses.filter((status) => status !== 429)).toEqual(
        Array<number>(MAX_PENDING).fill(path === 'login' ? 401 : 201),
      );
      expect(mostRunning).toBe(1);
      jest.restoreAllMocks();
      await signIn(email, PASSWORD).expect(200);
    },
    15_000,
  );

  it('is off together with the other rate limits', async () => {
    const unlimited = await createTestApp(container.getConnectionUri());
    try {
      const responses = await Promise.all(
        Array.from({ length: MAX_FAILURES + 5 }, () =>
          post(unlimited, 'login').send({ email, password: 'wrong' }),
        ),
      );
      expect(new Set(responses.map((response) => response.status))).toEqual(new Set([401]));
    } finally {
      await unlimited.close();
    }
  });
});

describe('LoginAttempts', () => {
  const wrong = () => Promise.resolve(null);
  let attempts: LoginAttempts;

  beforeEach(() => {
    jest.useFakeTimers({ now: 0 });
    attempts = new LoginAttempts(env);
  });
  afterEach(() => jest.useRealTimers());

  const block = async (email: string) => {
    for (let attempt = 0; attempt < MAX_FAILURES; attempt++) await attempts.limit(email, wrong);
  };

  it('unblocks when the window ends, even if someone keeps trying', async () => {
    await block('a');
    jest.setSystemTime(WINDOW_MS - 1);
    await expect(attempts.limit('a', wrong)).rejects.toMatchObject({ status: 429 });

    jest.setSystemTime(WINDOW_MS);

    await expect(attempts.limit('a', wrong)).resolves.toBeNull();
  });

  it('does not count a check that failed for another reason', async () => {
    const broken = () => Promise.reject(new Error('database is down'));
    for (let attempt = 0; attempt <= MAX_FAILURES; attempt++) {
      await expect(attempts.limit('a', broken)).rejects.toThrow('database is down');
    }

    await expect(attempts.limit('a', wrong)).resolves.toBeNull();
  });

  it('remembers a limited number of emails and drops the oldest first', async () => {
    await block('oldest');
    await block('newer');
    for (let index = 0; index < MAX_EMAILS - 1; index++) await attempts.limit(`${index}`, wrong);

    expect(attempts.size).toBe(MAX_EMAILS);
    await expect(attempts.limit('newer', wrong)).rejects.toMatchObject({ status: 429 });
    await expect(attempts.limit('oldest', wrong)).resolves.toBeNull();
  });

  it('forgets nothing because of requests that were refused without a hash', async () => {
    await block('oldest');
    for (let index = 0; index < MAX_EMAILS - 1; index++) await attempts.limit(`${index}`, wrong);

    const busy = () => Promise.reject(new Error('busy'));
    for (let index = 0; index < 50; index++) {
      await attempts.limit(`new-${index}`, busy).catch(() => undefined);
    }

    expect(attempts.size).toBe(MAX_EMAILS);
    await expect(attempts.limit('oldest', wrong)).rejects.toMatchObject({ status: 429 });
  });

  it('frees the memory of old windows', async () => {
    for (let index = 0; index < 100; index++) await attempts.limit(`${index}`, wrong);
    jest.setSystemTime(WINDOW_MS);

    await attempts.limit('new', wrong);

    expect(attempts.size).toBe(1);
  });
});

describe('PasswordQueue', () => {
  it('keeps working after a task fails', async () => {
    const queue = new PasswordQueue(env);
    for (let index = 0; index <= MAX_PENDING; index++) {
      await expect(queue.run(() => Promise.reject(new Error('failed')))).rejects.toThrow('failed');
    }

    await expect(queue.run(() => Promise.resolve('done'))).resolves.toBe('done');
  });
});
