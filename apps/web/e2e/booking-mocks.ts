// The booking endpoints are stood in for at the network level: the tests decide which hours are
// taken and how the API answers. Every fake answer goes through its schema of @courtbook/shared,
// so it cannot drift from the contract. Nothing of this is part of the app.
import { randomUUID } from 'node:crypto';
import type { Page, Route } from '@playwright/test';
import {
  availabilityResponseSchema,
  bookingSchema,
  quoteResponseSchema,
  type Booking,
  type BookingPayment,
  type PaymentStatus,
  type CreateBookingRequest,
  type ErrorCode,
  type SlotStatus,
  type VenueDetail,
} from '@courtbook/shared';

export const todayInVietnam = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());

export const daysFromToday = (days: number) =>
  new Date(Date.parse(todayInVietnam()) + days * 86_400_000).toISOString().slice(0, 10);

const minuteOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
export const instantOf = (date: string, time: string) =>
  new Date(Date.parse(`${date}T00:00:00+07:00`) + minuteOf(time) * 60_000).toISOString();

/** 40.000đ per half hour, 60.000đ from 17:00 */
const priceAt = (minute: number) => (minute >= 17 * 60 ? 60_000 : 40_000);

export const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

export const apiError = (route: Route, status: number, code: ErrorCode, message = 'Lỗi giả lập') =>
  json(route, status, { code, message, details: {}, requestId: 'e2e' });

export async function venueDetail(page: Page, slug: string): Promise<VenueDetail> {
  return (await page.request.get(`/api/v1/venues/${slug}`)).json();
}

/** Court by position, "08:00" to "10:00", taken in this way */
export type Block = [court: number, from: string, to: string, status: SlotStatus];

export async function mockAvailability(
  page: Page,
  venue: VenueDetail,
  options: {
    /** Read again for every request, so a test can take hours away while the page is open */
    blocks?: () => Block[];
    /** What the server thinks the time is, today. Without it: before opening. */
    clock?: string;
    /** The day the server is in. Without it: the real one, which moves at midnight. */
    today?: string;
  } = {},
) {
  await page.route('**/api/v1/venues/*/availability*', (route) => {
    const date = new URL(route.request().url()).searchParams.get('date')!;
    const blocks = options.blocks?.() ?? [];
    const courts = venue.courts.map((court, index) => {
      const slots = [];
      for (let minute = venue.openMinute; minute < venue.closeMinute; minute += 30) {
        const block = blocks.find(
          ([at, from, to]) => at === index && minute >= minuteOf(from) && minute < minuteOf(to),
        );
        slots.push({
          startMinute: minute,
          status: block?.[3] ?? 'AVAILABLE',
          price: priceAt(minute),
        });
      }
      return { ...court, slots };
    });
    const serverTime =
      date === (options.today ?? todayInVietnam())
        ? instantOf(date, options.clock ?? '00:01')
        : new Date().toISOString();
    const { openMinute, closeMinute, id } = venue;
    const body = { venueId: id, date, openMinute, closeMinute, courts, serverTime };
    return json(route, 200, availabilityResponseSchema.parse(body));
  });
}

export async function mockQuote(page: Page) {
  await page.route('**/api/v1/bookings/quote', (route) => {
    const { courtId, date, startMinute, endMinute } = route
      .request()
      .postDataJSON() as CreateBookingRequest;
    const slots = [];
    for (let minute = startMinute; minute < endMinute; minute += 30) {
      slots.push({ startMinute: minute, price: priceAt(minute) });
    }
    const totalAmount = slots.reduce((sum, slot) => sum + slot.price, 0);
    // A made-up deposit: the web app must show whatever the API says
    const depositAmount = 54_000;
    const at = (minute: number) =>
      new Date(Date.parse(`${date}T00:00:00+07:00`) + minute * 60_000).toISOString();
    return json(
      route,
      200,
      quoteResponseSchema.parse({
        courtId,
        startAt: at(startMinute),
        endAt: at(endMinute),
        totalAmount,
        depositAmount,
        payAtVenueAmount: totalAmount - depositAmount,
        slots,
      }),
    );
  });
}

export function fakePayment(
  status: PaymentStatus,
  overrides: Partial<BookingPayment> = {},
): BookingPayment {
  return {
    id: randomUUID(),
    txnRef: 'CB7F3K2Q1',
    status,
    amount: 54_000,
    refundAmount: 0,
    createdAt: new Date().toISOString(),
    paidAt: status === 'PENDING' || status === 'FAILED' ? null : new Date().toISOString(),
    refundedAt: status === 'REFUNDED' ? new Date().toISOString() : null,
    ...overrides,
  };
}

export function fakeBooking(overrides: Partial<Booking> = {}): Booking {
  const date = daysFromToday(3);
  return bookingSchema.parse({
    id: randomUUID(),
    code: 'CB-7F3K2Q',
    status: 'PENDING_PAYMENT',
    source: 'ONLINE',
    startAt: instantOf(date, '18:00'),
    endAt: instantOf(date, '19:30'),
    totalAmount: 180_000,
    depositAmount: 54_000,
    payAtVenueAmount: 126_000,
    holdExpiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    note: null,
    cancelledAt: null,
    cancelReason: null,
    cancelledBy: null,
    createdAt: new Date().toISOString(),
    venue: {
      id: randomUUID(),
      slug: 'cau-long-may-tre',
      name: 'Cầu lông Mây Tre',
      address: '18 Đường Gió Nồm',
      district: 'Quận 7',
      city: 'TP. Hồ Chí Minh',
      phone: '0900000051',
    },
    court: { id: randomUUID(), name: 'Sân 1', sport: 'BADMINTON' },
    payments: [],
    cancellation: { refundPercent: 100, refundAmount: 0 },
    serverTime: new Date().toISOString(),
    ...overrides,
  });
}
