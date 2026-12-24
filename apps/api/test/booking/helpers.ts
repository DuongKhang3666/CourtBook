import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { type Prisma, PrismaClient, type User } from '../../src/generated/prisma/client';
import { TokensService } from '../../src/modules/auth/tokens.service';
import { api, type TestApp } from '../catalog/helpers';

export type Customer = User & { cookie: string };

/** Signed in without a password. Expires after 15 minutes, also when the clock is frozen. */
export const cookieFor = async (app: TestApp, userId: string) =>
  `access_token=${await app.get(TokensService).signAccess(userId)}`;

let sequence = 0;

/** Straight to the database: hashing 100 real passwords would take longer than the test. */
export async function createCustomers(app: TestApp, count: number): Promise<Customer[]> {
  const users = await app.get(PrismaService).user.createManyAndReturn({
    data: Array.from({ length: count }, () => {
      const number = ++sequence;
      return {
        email: `booker-${number}@example.test`,
        passwordHash: 'not-a-real-hash',
        fullName: `Khách ${number}`,
        phone: `09${String(number).padStart(8, '0')}`,
        role: 'CUSTOMER' as const,
      };
    }),
  });
  return Promise.all(
    users.map(async (user) => ({ ...user, cookie: await cookieFor(app, user.id) })),
  );
}

export type Range = { courtId: string; date: string; startMinute: number; endMinute: number };

export const book = (app: TestApp, customer: { cookie: string }, body: Range & { note?: string }) =>
  api(app, customer.cookie).post('bookings').send(body);

/** `{ '201': 1, '409 SLOT_TAKEN': 99 }` */
export function countAnswers(responses: { status: number; body: { code?: string } }[]) {
  const counts: Record<string, number> = {};
  for (const { status, body } of responses) {
    const answer = status < 400 ? `${status}` : `${status} ${body.code}`;
    counts[answer] = (counts[answer] ?? 0) + 1;
  }
  return counts;
}

/** Connections of its own, so that a test can hold a lock without using up those of the app. */
export const newClient = (databaseUrl: string) =>
  new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });

/**
 * Runs `whileLocked` while another transaction holds the row of the court, like an owner who is
 * saving new prices or a customer who is booking. The lock ends when it returns.
 */
export async function withLockedCourt<T>(
  other: PrismaClient,
  courtId: string,
  whileLocked: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return other.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM courts WHERE id = ${courtId}::uuid FOR NO KEY UPDATE`;
      return whileLocked(tx);
    },
    { timeout: 30_000 },
  );
}

/** Resolves when `count` queries are waiting for a lock. Fails after 5 seconds. */
export async function untilWaiting(client: PrismaClient, count = 1) {
  for (let tries = 0; tries < 250; tries++) {
    const [row] = await client.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE wait_event_type = 'Lock'`;
    if (row!.waiting >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Expected ${count} waiting queries`);
}

/**
 * Stops `new Date()` at this moment and leaves the timers alone, which the database driver needs.
 * Undo it with `jest.useRealTimers()`. Cookies must be made after this.
 */
export function freezeTime(now: Date) {
  jest.useFakeTimers({
    now,
    doNotFake: [
      'hrtime',
      'nextTick',
      'performance',
      'queueMicrotask',
      'setImmediate',
      'clearImmediate',
      'setInterval',
      'clearInterval',
      'setTimeout',
      'clearTimeout',
    ],
  });
}
