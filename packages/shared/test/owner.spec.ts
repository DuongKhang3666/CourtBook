import {
  calendarQuerySchema,
  createVenueRequestSchema,
  rejectVenueRequestSchema,
  replacePriceRulesRequestSchema,
  reportSummaryQuerySchema,
  updateVenueRequestSchema,
} from '../src';

const venue = {
  name: 'Sân Thử Nghiệm',
  address: '1 Đường Thử',
  district: 'Quận 1',
  city: 'TP.HCM',
  phone: '0900000000',
  openMinute: 300,
  closeMinute: 1320,
};

describe('venue schemas', () => {
  const accepts = (change: object) =>
    createVenueRequestSchema.safeParse({ ...venue, ...change }).success;

  it('accepts a venue open until midnight', () => {
    expect(accepts({ closeMinute: 1440 })).toBe(true);
  });

  it.each([
    ['closing before opening', { closeMinute: 300 }],
    ['opening at 5:15', { openMinute: 315 }],
    ['an image link that runs a script', { imageUrls: ['javascript:alert(1)'] }],
  ])('refuses %s', (_case, change) => {
    expect(accepts(change)).toBe(false);
  });

  it('an update keeps only the fields that were sent', () => {
    expect(updateVenueRequestSchema.parse({ name: 'Tên mới' })).toEqual({ name: 'Tên mới' });
  });

  it('an update compares the opening hours when both are sent', () => {
    const hours = { openMinute: 600, closeMinute: 540 };

    expect(updateVenueRequestSchema.safeParse(hours).success).toBe(false);
    expect(updateVenueRequestSchema.safeParse({ openMinute: 600 }).success).toBe(true);
  });
});

describe('replacePriceRulesRequestSchema', () => {
  const morning = { dayType: 'WEEKDAY', startMinute: 300, endMinute: 1020, pricePerHour: 80_000 };
  const evening = { ...morning, startMinute: 1020, endMinute: 1320, pricePerHour: 120_000 };
  const accepts = (...rules: object[]) =>
    replacePriceRulesRequestSchema.safeParse({ rules }).success;

  it('accepts touching rules, the same time on another day type, and an empty list', () => {
    expect(accepts(morning, evening)).toBe(true);
    expect(accepts(morning, { ...morning, dayType: 'WEEKEND' })).toBe(true);
    expect(accepts()).toBe(true);
  });

  it('refuses overlapping rules in any order', () => {
    const early = { ...evening, startMinute: 990 };

    expect(accepts(morning, early)).toBe(false);
    expect(accepts(early, morning)).toBe(false);
  });

  it.each([
    ['an odd price', { pricePerHour: 80_001 }],
    ['a price with decimals', { pricePerHour: 80_000.5 }],
    ['a negative price', { pricePerHour: -2 }],
    ['a price of 0', { pricePerHour: 0 }],
    ['a start at 5:15', { startMinute: 315 }],
    ['an end before the start', { endMinute: 240 }],
  ])('refuses %s', (_case, change) => {
    expect(accepts({ ...morning, ...change })).toBe(false);
  });
});

it.each([
  ['calendar', calendarQuerySchema],
  ['report', reportSummaryQuerySchema],
])('%s accepts a single day but not a reversed range', (_name, schema) => {
  expect(schema.safeParse({ from: '2026-12-24', to: '2026-12-24' }).success).toBe(true);
  expect(schema.safeParse({ from: '2026-12-25', to: '2026-12-24' }).success).toBe(false);
});

it.each([
  ['calendar', calendarQuerySchema, '2026-12-31', '2027-01-01'], // 31 and 32 days
  ['report', reportSummaryQuerySchema, '2027-12-01', '2027-12-02'], // 366 and 367 days
])('%s limits the number of days', (_name, schema, longest, tooLong) => {
  const from = '2026-12-01';

  expect(schema.safeParse({ from, to: longest }).success).toBe(true);
  expect(schema.safeParse({ from, to: tooLong }).success).toBe(false);
});

describe.each([
  ['calendar', calendarQuerySchema],
  ['report', reportSummaryQuerySchema],
])('%s with a wrong date', (_name, schema) => {
  const day = '2026-12-24';

  it.each(['', 'x', '24/12/2026', '2026-02-30', '1999-12-31'])(
    '%j is the only problem',
    (wrong) => {
      const pathsOf = (range: object) => [
        ...new Set(schema.safeParse(range).error?.issues.map((issue) => issue.path.join('.'))),
      ];
      const messagesOf = (range: object) =>
        schema.safeParse(range).error?.issues.map((issue) => issue.message) ?? [];

      expect(pathsOf({ from: wrong, to: day })).toEqual(['from']);
      expect(pathsOf({ from: day, to: wrong })).toEqual(['to']);
      for (const range of [
        { from: day, to: wrong },
        { from: wrong, to: day },
      ]) {
        expect(messagesOf(range).join()).not.toMatch(/tối đa|không được trước/);
      }
    },
  );
});

it('rejecting a venue requires a reason', () => {
  expect(rejectVenueRequestSchema.safeParse({ reason: '  ' }).success).toBe(false);
});
