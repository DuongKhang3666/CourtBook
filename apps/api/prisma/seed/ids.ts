// Every row made by the seed has an id that starts with "de300000" (it reads like "demo").
// The API uses random ids, so this prefix is how the seed knows which rows it may delete.

const KINDS = {
  user: 1,
  venue: 2,
  venueImage: 3,
  court: 4,
  priceRule: 5,
  booking: 6,
  payment: 7,
} as const;

export function demoId(kind: keyof typeof KINDS, number: number): string {
  return `de300000-0000-4000-800${KINDS[kind]}-${String(number).padStart(12, '0')}`;
}

/** For a Prisma filter: `where: { id: demoIds('booking') }`. PostgreSQL can compare uuids. */
export const demoIds = (kind: keyof typeof KINDS) => ({
  gte: demoId(kind, 0),
  lte: demoId(kind, 999_999_999_999),
});
