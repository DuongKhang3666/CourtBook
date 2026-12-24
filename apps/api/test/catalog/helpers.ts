import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import type { Prisma, UserRole } from '../../src/generated/prisma/client';
import { instantOf, vietnamDateOf } from '../../src/modules/availability/vietnam-time';
import { createUser, login } from '../auth/helpers';
import { testClient } from '../helpers/app';

export type TestApp = INestApplication<App>;

export async function signUp(app: TestApp, email: string, role: UserRole) {
  const user = await createUser(app, email, role);
  return { id: user.id, cookie: (await login(app, email)).access };
}

export const api = (app: TestApp, cookie = '') => {
  const call = (method: 'get' | 'post' | 'patch' | 'put', path: string) =>
    testClient(app)[method](`/api/v1/${path}`).set('Cookie', cookie);
  return {
    get: (path: string) => call('get', path),
    post: (path: string) => call('post', path),
    patch: (path: string) => call('patch', path),
    put: (path: string) => call('put', path),
  };
};

/** A date in Vietnam, `days` from today. */
export const dateIn = (days: number, now = new Date()) =>
  vietnamDateOf(new Date(now.getTime() + days * 24 * 60 * 60 * 1000));

export const allWeek = (startMinute: number, endMinute: number, pricePerHour: number) =>
  (['WEEKDAY', 'WEEKEND'] as const).map((dayType) => ({
    dayType,
    startMinute,
    endMinute,
    pricePerHour,
  }));

let sequence = 0;

type VenueOptions = Partial<Prisma.VenueUncheckedCreateInput> & {
  courts?: {
    name?: string;
    sport?: 'BADMINTON' | 'PICKLEBALL';
    isActive?: boolean;
    rules?: ReturnType<typeof allWeek>;
  }[];
};

/** Straight to the database. Open 17:00-21:00, ACTIVE, one badminton court at 100.000/hour. */
export async function createVenue(app: TestApp, ownerId: string, options: VenueOptions = {}) {
  const { courts = [{}], ...fields }: VenueOptions = options;
  const number = ++sequence;
  return app.get(PrismaService).venue.create({
    data: {
      ownerId,
      name: `Venue ${number}`,
      slug: `venue-${number}`,
      address: '1 Test Street',
      district: 'Test District',
      city: 'Test City',
      phone: '0900000000',
      openMinute: 1020,
      closeMinute: 1260,
      status: 'ACTIVE',
      ...fields,
      courts: {
        create: courts.map(({ rules = allWeek(1020, 1260, 100_000), ...court }, index) => ({
          name: `Sân ${index + 1}`,
          sport: 'BADMINTON' as const,
          ...court,
          priceRules: { create: rules },
        })),
      },
    },
    include: { courts: { orderBy: { name: 'asc' } } },
  });
}

/** A booking straight to the database, from minute `start` to `end` of a date in Vietnam. */
export async function createBooking(
  app: TestApp,
  { courtId, userId }: { courtId: string; userId: string },
  date: string,
  start: number,
  end: number,
  overrides: Partial<Prisma.BookingUncheckedCreateInput> = {},
) {
  return app.get(PrismaService).booking.create({
    data: {
      code: `T-${++sequence}`,
      courtId,
      userId,
      createdById: userId,
      source: 'ONLINE',
      status: 'CONFIRMED',
      startAt: instantOf(date, start),
      endAt: instantOf(date, end),
      totalAmount: 100_000,
      depositAmount: 30_000,
      ...overrides,
    },
  });
}
