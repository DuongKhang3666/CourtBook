import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { describeError } from '../../src/common/logging/describe-error';
import { PrismaClient } from '../../src/generated/prisma/client';
import { ADMIN, CUSTOMERS, DEMO_PASSWORD, LOCAL_ADMIN_PASSWORD, OWNERS } from './demo-data';
import { checkTarget } from './safety';
import { seedDemoData } from './seed';
import { summarize } from './summary';

// `pnpm db:seed`. See the README for the accounts and for seeding a deployed database.

async function main() {
  // Variables that are already set win over the file
  const envFile = resolve(__dirname, '../../../../.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);

  const { databaseUrl, target, adminPassword } = checkTarget(process.env);
  console.log(`Seeding ${target} ...`);

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl, connectionTimeoutMillis: 10_000 }),
  });
  try {
    const now = new Date();
    const result = await seedDemoData(prisma, { now, adminPassword });
    const { from, to, venues, bookingsByStatus, paymentsByStatus } = summarize(result, now);

    console.log('Demo bookings by source and status:');
    console.table(bookingsByStatus);
    console.log('Payments by status:');
    console.table(paymentsByStatus);
    console.log(`Dashboard figures from ${from} to ${to}, demo bookings only:`);
    console.table(venues);
    if (result.skipped > 0) {
      console.log(`${result.skipped} demo bookings left out: other bookings use that time.`);
    }

    const adminHint =
      adminPassword === LOCAL_ADMIN_PASSWORD ? LOCAL_ADMIN_PASSWORD : 'SEED_ADMIN_PASSWORD';
    console.log(`Customer: ${CUSTOMERS[0].email} / ${DEMO_PASSWORD}`);
    console.log(`Owner:    ${OWNERS[0].email} / ${DEMO_PASSWORD}`);
    console.log(`Admin:    ${ADMIN.email} / ${adminHint}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  // Database errors repeat the values of the query, so they are not printed as they are
  console.error(describeError(error));
  process.exitCode = 1;
});
