import { Logger } from '@nestjs/common';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { INestApplication } from '@nestjs/common';
import { SafeLogger } from '../../src/common/logging/safe-logger';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import { createTestApp } from '../helpers/app';
import { startPostgres } from '../helpers/postgres';

const HASH = 'S3CRET-HASH';
const user = {
  email: 'a@example.com',
  passwordHash: HASH,
  fullName: 'A',
  phone: '0900000000',
  role: 'CUSTOMER' as const,
};

describe('database errors in the log', () => {
  let container: StartedPostgreSqlContainer;
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    container = await startPostgres();
    app = await createTestApp(container.getConnectionUri());
    prisma = app.get(PrismaService);
    await prisma.user.create({ data: user });
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await container?.stop();
  });

  /** Everything the logger writes for one call. */
  function written(log: (logger: SafeLogger) => void): string {
    const chunks: string[] = [];
    const capture = (chunk: unknown) => chunks.push(String(chunk)) > 0;
    const spies = [
      jest.spyOn(process.stdout, 'write').mockImplementation(capture),
      jest.spyOn(process.stderr, 'write').mockImplementation(capture),
    ];
    log(new SafeLogger());
    spies.forEach((spy) => spy.mockRestore());
    return chunks.join('');
  }

  const failures: [string, () => Promise<unknown>, RegExp][] = [
    [
      'a check constraint (PostgreSQL reports the whole row)',
      () => prisma.user.create({ data: { ...user, email: 'UPPER@example.com' } }),
      /23514.*users_email_lowercase/,
    ],
    ['a unique constraint', () => prisma.user.create({ data: user }), /P2002.*users_email_key/],
    [
      'a value of the wrong type',
      () => prisma.user.findUnique({ where: { id: `${HASH}-not-a-uuid` } }),
      /22P02/,
    ],
    ['a raw query', () => prisma.$queryRaw`SELECT ${HASH}::int`, /P2010/],
    [
      'a query Prisma rejects before sending it',
      () => prisma.user.create({ data: { ...user, role: HASH as never } }),
      /PrismaClientValidationError/,
    ],
  ];

  it.each(failures)('hides the data of %s', async (_name, query, stillShown) => {
    const error: Error = await query().then(
      () => Promise.reject(new Error('the query should fail')),
      (reason: Error) => reason,
    );

    // The ways code logs errors: the object (scheduled jobs), and one wrapped in another error
    const output = written((logger) => {
      logger.error(error);
      logger.warn(error);
      logger.error(new Error('job failed', { cause: error }));
    });

    expect(output).not.toContain(HASH);
    expect(output).not.toContain('@example.com');
    expect(output).toMatch(stillShown);
    expect(output).toContain('logging.spec.ts');
  });

  it('is used by Logger instances once installed, as in main.ts', () => {
    const error = Object.assign(new Error(HASH), { name: 'PrismaClientUnknownRequestError' });

    const output = written((logger) => {
      Logger.overrideLogger(logger);
      new Logger('Scheduler').error(error);
    });
    Logger.overrideLogger(false);

    expect(output).toContain('PrismaClientUnknownRequestError');
    expect(output).not.toContain(HASH);
  });
});
