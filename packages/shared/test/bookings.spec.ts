import {
  availabilityQuerySchema,
  availabilityResponseSchema,
  cancelBookingRequestSchema,
  createBlockRequestSchema,
  createBookingRequestSchema,
  createWalkInRequestSchema,
  myBookingsQuerySchema,
  quoteResponseSchema,
  venueListQuerySchema,
} from '../src';

const id = '3f0c8a52-6d0b-4c38-9a77-0d6f3d1f2b11';
// 18:00-19:30
const valid = { courtId: id, date: '2026-12-24', startMinute: 1080, endMinute: 1170 };
const accepts = (change: object) =>
  createBookingRequestSchema.safeParse({ ...valid, ...change }).success;

describe('createBookingRequestSchema', () => {
  it.each([
    ['1 hour', { endMinute: 1140 }],
    ['4 hours', { endMinute: 1320 }],
    ['a booking that ends at midnight', { startMinute: 1380, endMinute: 1440 }],
    ['a leap day', { date: '2028-02-29' }],
  ])('accepts %s', (_case, change) => {
    expect(accepts(change)).toBe(true);
  });

  it.each([
    ['30 minutes', { endMinute: 1110 }],
    ['4.5 hours', { endMinute: 1350 }],
    ['an end before the start', { endMinute: 1020 }],
    ['a start at 18:15', { startMinute: 1095 }],
    ['an end at 19:20', { endMinute: 1160 }],
    ['a range past midnight', { startMinute: 1410, endMinute: 1470 }],
    ['minutes sent as text', { startMinute: '1080' }],
    ['a date that does not exist', { date: '2026-02-30' }],
    ['the year 0', { date: '0000-01-01' }],
    ['the year 1', { date: '0001-01-01' }],
    ['the year 9999', { date: '9999-12-31' }],
    ['a date in another format', { date: '24/12/2026' }],
    ['a date with a time', { date: '2026-12-24T18:00:00Z' }],
    ['a broken court id', { courtId: '1' }],
  ])('refuses %s', (_case, change) => {
    expect(accepts(change)).toBe(false);
  });

  it('drops an amount sent by the client', () => {
    expect(
      createBookingRequestSchema.parse({ ...valid, totalAmount: 1, depositAmount: 1 }),
    ).toEqual(valid);
  });
});

it('a quote must say how much is paid now and at the venue', () => {
  // The example from section 4 of the spec
  const quote = {
    courtId: id,
    startAt: '2026-12-24T09:30:00.000Z',
    endAt: '2026-12-24T11:00:00.000Z',
    slots: [
      { startMinute: 990, price: 40_000 },
      { startMinute: 1020, price: 60_000 },
      { startMinute: 1050, price: 60_000 },
    ],
    totalAmount: 160_000,
    depositAmount: 48_000,
    payAtVenueAmount: 112_000,
  };

  expect(quoteResponseSchema.parse(quote)).toEqual(quote);
  expect(quoteResponseSchema.safeParse({ ...quote, depositAmount: undefined }).success).toBe(false);
});

it('cancelling works without a request body', () => {
  expect(cancelBookingRequestSchema.parse(undefined)).toEqual({});
  expect(cancelBookingRequestSchema.parse({ reason: 'Bận' })).toEqual({ reason: 'Bận' });
});

it('a walk-in follows the 1-4 hour limit, a block does not', () => {
  const fullDay = { date: '2026-12-24', startMinute: 300, endMinute: 1320 };

  expect(
    createWalkInRequestSchema.safeParse({ ...fullDay, customerName: 'Khách lẻ' }).success,
  ).toBe(false);
  expect(createBlockRequestSchema.safeParse(fullDay).success).toBe(true);
  expect(createBlockRequestSchema.safeParse({ ...fullDay, endMinute: 300 }).success).toBe(false);
});

describe('query strings', () => {
  it('treats empty parameters as missing and fills in the page', () => {
    const query = { q: '', district: '', sport: '', date: '', page: '', limit: '' };

    expect(venueListQuerySchema.parse(query)).toEqual({ page: 1, limit: 20 });
    expect(venueListQuerySchema.parse({})).toEqual({ page: 1, limit: 20 });
  });

  it('converts page and limit to numbers', () => {
    expect(venueListQuerySchema.parse({ page: '2', limit: '10' })).toMatchObject({
      page: 2,
      limit: 10,
    });
  });

  it.each([{ page: '0' }, { limit: '51' }, { page: 'x' }, { sport: 'TENNIS' }, { date: 'today' }])(
    'refuses %j',
    (query) => {
      expect(venueListQuerySchema.safeParse(query).success).toBe(false);
    },
  );

  it('requires a date for the availability grid', () => {
    expect(availabilityQuerySchema.safeParse({}).success).toBe(false);
  });

  it('refuses an unknown tab', () => {
    expect(myBookingsQuerySchema.safeParse({ tab: 'ALL' }).success).toBe(false);
  });
});

it('availabilityResponseSchema removes everything about the customer', () => {
  const slot = { startMinute: 1080, status: 'BOOKED', price: 60_000 };
  const response = availabilityResponseSchema.parse({
    venueId: id,
    date: '2026-12-24',
    openMinute: 300,
    closeMinute: 1320,
    serverTime: '2026-12-24T10:00:00.000Z',
    courts: [
      {
        id,
        name: 'Sân 1',
        sport: 'BADMINTON',
        slots: [{ ...slot, customerName: 'Khách', customerPhone: '0900000000', bookingId: id }],
      },
    ],
  });

  expect(response.courts[0]?.slots).toEqual([slot]);
});
