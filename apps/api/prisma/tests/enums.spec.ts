import * as shared from '@courtbook/shared';
import * as prisma from '../../src/generated/prisma/enums';

// The web app cannot import Prisma, so the enums exist twice. This test fails when they differ.
describe('enums in packages/shared', () => {
  it.each(Object.keys(prisma) as (keyof typeof prisma)[])('%s matches Prisma', (name) => {
    expect(shared[name]).toEqual(prisma[name]);
  });
});
