import type { z } from 'zod';
import {
  adminRefundListQuerySchema,
  adminVenueListQuerySchema,
  availabilityQuerySchema,
  calendarQuerySchema,
  cancelBookingRequestSchema,
  createBlockRequestSchema,
  createBookingRequestSchema,
  createCourtRequestSchema,
  createVenueRequestSchema,
  createWalkInRequestSchema,
  idParamSchema,
  loginRequestSchema,
  myBookingsQuerySchema,
  paymentIdParamSchema,
  quoteRequestSchema,
  registerRequestSchema,
  rejectVenueRequestSchema,
  replacePriceRulesRequestSchema,
  reportSummaryQuerySchema,
  updateCourtRequestSchema,
  updateVenueRequestSchema,
  venueListQuerySchema,
  venueSlugParamSchema,
} from '../src';

// Rules that every request must follow, checked on all request schemas at once.
// Add new request schemas to this list together with a valid example.

const id = '3f0c8a52-6d0b-4c38-9a77-0d6f3d1f2b11';
const range = { date: '2026-12-24', startMinute: 1080, endMinute: 1170 };
const dates = { from: '2026-12-01', to: '2026-12-24' };
const venue = {
  name: 'Sân Thử Nghiệm',
  description: 'Mô tả',
  address: '1 Đường Thử',
  district: 'Quận 1',
  city: 'TP.HCM',
  phone: '0900000000',
  openMinute: 300,
  closeMinute: 1320,
  imageUrls: ['https://example.test/a.jpg'],
};
const account = {
  email: 'khach@example.test',
  password: 'mat-khau-dai',
  fullName: 'Khách Thử',
  phone: '0900000000',
  role: 'CUSTOMER',
};
const rule = { dayType: 'WEEKDAY', startMinute: 300, endMinute: 1020, pricePerHour: 80_000 };

const requests: [string, z.ZodType, Record<string, unknown>][] = [
  ['register', registerRequestSchema, account],
  ['login', loginRequestSchema, { email: account.email, password: account.password }],
  [
    'venue list',
    venueListQuerySchema,
    { q: 'sân', district: 'Quận 1', sport: 'BADMINTON', date: '2026-12-24', page: '1', limit: '9' },
  ],
  ['venue slug', venueSlugParamSchema, { slug: 'san-thu-nghiem' }],
  ['availability', availabilityQuerySchema, { date: '2026-12-24' }],
  ['quote', quoteRequestSchema, { ...range, courtId: id }],
  ['create booking', createBookingRequestSchema, { ...range, courtId: id, note: 'Ghi chú' }],
  ['my bookings', myBookingsQuerySchema, { tab: 'UPCOMING', page: '1', limit: '9' }],
  ['cancel booking', cancelBookingRequestSchema, { reason: 'Bận' }],
  ['create venue', createVenueRequestSchema, venue],
  ['update venue', updateVenueRequestSchema, venue],
  ['create court', createCourtRequestSchema, { name: 'Sân 1', sport: 'BADMINTON' }],
  ['update court', updateCourtRequestSchema, { name: 'Sân 1', sport: 'BADMINTON', isActive: true }],
  ['price rules', replacePriceRulesRequestSchema, { rules: [rule] }],
  ['calendar', calendarQuerySchema, dates],
  [
    'walk-in',
    createWalkInRequestSchema,
    { ...range, customerName: 'Khách lẻ', customerPhone: '0900000000', note: 'Ghi chú' },
  ],
  ['block', createBlockRequestSchema, { ...range, note: 'Bảo trì' }],
  ['report', reportSummaryQuerySchema, { ...dates, venueId: id }],
  ['admin venues', adminVenueListQuerySchema, { status: 'ACTIVE', page: '1', limit: '9' }],
  ['reject venue', rejectVenueRequestSchema, { reason: 'Thiếu ảnh' }],
  ['admin refunds', adminRefundListQuerySchema, { status: 'REFUNDED', page: '1', limit: '9' }],
  ['id parameter', idParamSchema, { id }],
  ['payment id parameter', paymentIdParamSchema, { paymentId: id }],
];

describe.each(requests)('%s', (_name, schema, valid) => {
  it('accepts the valid example', () => {
    expect(schema.safeParse(valid).error).toBeUndefined();
  });

  it('refuses the NUL character, which PostgreSQL cannot store', () => {
    for (const [field, value] of Object.entries(valid)) {
      const broken = Array.isArray(value)
        ? value.map((item) => (typeof item === 'string' ? `${item}\0` : item))
        : `${value}\0`;
      if (JSON.stringify(broken) === JSON.stringify(value)) continue;

      expect([field, schema.safeParse({ ...valid, [field]: broken }).success]).toEqual([
        field,
        false,
      ]);
    }
  });

  it('explains every problem in Vietnamese', () => {
    const wrongValues = [
      undefined,
      null,
      '',
      'x',
      'x'.repeat(3000),
      5,
      -1,
      1.5,
      true,
      [],
      {},
      [{}],
    ];
    const inputs = [
      ...wrongValues,
      ...Object.keys(valid).flatMap((field) =>
        wrongValues.map((value) => ({ ...valid, [field]: value })),
      ),
    ];
    const messages = inputs.flatMap(
      (input) => schema.safeParse(input).error?.issues.map((issue) => issue.message) ?? [],
    );

    // Words from the default messages of Zod
    const english = messages.filter((message) => /invalid|too |expected|must|unrec/i.test(message));
    expect([...new Set(english)]).toEqual([]);
  });
});
