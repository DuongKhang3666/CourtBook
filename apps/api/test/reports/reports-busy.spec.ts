import type { PrismaService } from '../../src/common/prisma/prisma.service';
import { Prisma } from '../../src/generated/prisma/client';
import { ReportsService } from '../../src/modules/reports/reports.service';

/** A database whose transaction fails with this error. */
const serviceFailingWith = (error: Error) =>
  new ReportsService({
    $queryRaw: () => null,
    $transaction: () => Promise.reject(error),
  } as unknown as PrismaService);

const query = { from: '2027-03-01', to: '2027-03-31' };
const prismaError = (code: string, message: string) =>
  new Prisma.PrismaClientKnownRequestError(message, { code, clientVersion: 'test' });

it('answers 503 when the transaction of the report runs out of time', async () => {
  const error = prismaError('P2028', 'Transaction API error: Transaction already closed.');

  await expect(serviceFailingWith(error).summary('owner', query)).rejects.toMatchObject({
    code: 'DATABASE_UNAVAILABLE',
    status: 503,
  });
});

it('leaves other errors alone, so that a bug stays a 500', async () => {
  const error = prismaError('P2010', 'Raw query failed.');

  await expect(serviceFailingWith(error).summary('owner', query)).rejects.toBe(error);
});
