import { APP_TIME_ZONE } from '@courtbook/shared';
import { Prisma } from '../../generated/prisma/client';

// The two queries of the dashboard (section 8 of the spec). Days and hours are those of Vietnam.
//
// Neither depends on the clock. The status job may be late, but CONFIRMED and COMPLETED count the
// same, and a PENDING_PAYMENT booking counts nowhere, whether its hold has expired or not.

/** Which venues: all of one owner, or one of them. The owner is always part of the filter. */
export type ReportScope = { ownerId: string; venueId?: string };

const venuesOf = ({ ownerId, venueId }: ReportScope) =>
  venueId
    ? Prisma.sql`v.owner_id = ${ownerId}::uuid AND v.id = ${venueId}::uuid`
    : Prisma.sql`v.owner_id = ${ownerId}::uuid`;

/** The statuses of a booking that was really made: it counts, and its time counts as booked. */
const BOOKED = Prisma.sql`('CONFIRMED', 'COMPLETED', 'NO_SHOW')`;

const localStart = Prisma.sql`(b.start_at AT TIME ZONE ${APP_TIME_ZONE})`;

/** Bookings that are played on a day from `from` to `to`. Written so that the index is used. */
const playedBetween = (from: string, to: string) => Prisma.sql`
  b.start_at >= (${from}::date::timestamp AT TIME ZONE ${APP_TIME_ZONE})
  AND b.start_at < ((${to}::date + 1)::timestamp AT TIME ZONE ${APP_TIME_ZONE})`;

export type DailyTotals = { date: string; revenue: number; bookingCount: number };

/**
 * Revenue and number of bookings per day of play. Days without bookings have no row.
 *
 * A confirmed or played booking counts in full, the part paid at the venue included. For a
 * missed or cancelled one only the money that was paid and not given back counts. Payments are
 * added up per booking before the join, so a booking paid twice is still one row.
 */
export const dailyTotalsSql = (scope: ReportScope, from: string, to: string) => Prisma.sql`
  SELECT to_char(${localStart}, 'YYYY-MM-DD') AS date,
    SUM(CASE
      WHEN b.status IN ('CONFIRMED', 'COMPLETED') THEN b.total_amount
      WHEN b.status IN ('NO_SHOW', 'CANCELLED') THEN kept.amount
      ELSE 0
    END)::float8 AS revenue,
    (COUNT(*) FILTER (WHERE b.source <> 'BLOCK' AND b.status IN ${BOOKED}))::int AS "bookingCount"
  FROM venues v
  JOIN courts c ON c.venue_id = v.id
  JOIN bookings b ON b.court_id = c.id
  CROSS JOIN LATERAL (
    SELECT COALESCE(SUM(p.amount - p.refund_amount), 0) AS amount
    FROM payments p
    -- Only looked up for the statuses that need it
    WHERE p.booking_id = b.id AND p.paid_at IS NOT NULL AND b.status IN ('NO_SHOW', 'CANCELLED')
  ) kept
  WHERE ${venuesOf(scope)} AND ${playedBetween(from, to)}
  GROUP BY 1`;

/** Half hours of all courts together, for one hour of the day. */
export type HourlyOccupancy = { hour: number; booked: number; capacity: number };

/**
 * Booked and bookable half hours per hour of the day. Times are minutes from 00:00.
 *
 * - A court is in service when it is switched on in an approved venue, or when it was booked in
 *   the period. So a court that has since been switched off keeps its history.
 * - It offers the current opening hours, from the day it was added. Earlier times and hours are
 *   not stored.
 * - A booked half hour is always capacity, also outside today's opening hours.
 * - A blocked half hour is not.
 *
 * The capacity of the opening hours is multiplied (days x courts), not listed day by day: one row
 * per court, day and half hour took seconds for a big owner. The bookings then correct it: add
 * what was booked outside the offered time, take away what was blocked inside it.
 */
export const hourlyOccupancySql = (scope: ReportScope, from: string, to: string) => Prisma.sql`
  -- Bookings with the same court, time of day and kind, counted together
  WITH played AS (
    SELECT b.court_id,
      (EXTRACT(epoch FROM ${localStart}::time) / 60)::int AS start_minute,
      (EXTRACT(epoch FROM b.end_at - b.start_at) / 60)::int AS length,
      b.source = 'BLOCK' AS blocked,
      ${localStart}::date >= (c.created_at AT TIME ZONE ${APP_TIME_ZONE})::date AS after_added,
      COUNT(*) AS times
    FROM venues v
    JOIN courts c ON c.venue_id = v.id
    JOIN bookings b ON b.court_id = c.id
    WHERE ${venuesOf(scope)} AND ${playedBetween(from, to)} AND b.status IN ${BOOKED}
    GROUP BY 1, 2, 3, 4, 5
  ),
  -- The courts in service, each with the first day of the period on which it existed
  service AS (
    SELECT c.id, v.open_minute, v.close_minute,
      GREATEST(${from}::date, (c.created_at AT TIME ZONE ${APP_TIME_ZONE})::date) AS first_day
    FROM venues v
    JOIN courts c ON c.venue_id = v.id
    WHERE ${venuesOf(scope)}
      AND ((c.is_active AND v.status = 'ACTIVE')
        OR c.id IN (SELECT court_id FROM played WHERE NOT blocked))
  ),
  -- Capacity of the opening hours: every half hour of a court, times its number of days
  opening AS (
    SELECT minute / 60 AS hour, SUM(${to}::date - first_day + 1) AS half_hours
    FROM service
    CROSS JOIN generate_series(open_minute, close_minute - 30, 30) AS minute
    WHERE first_day <= ${to}::date
    GROUP BY 1
  ),
  -- The bookings cut into half hours. "offered" says whether "opening" counted that half hour.
  halves AS (
    SELECT minute / 60 AS hour, p.blocked, p.times,
      -- A court that is only blocked may be out of service: then there is no row in "service"
      COALESCE(p.after_added AND minute >= s.open_minute AND minute < s.close_minute, false)
        AS offered
    FROM played p
    LEFT JOIN service s ON s.id = p.court_id
    CROSS JOIN generate_series(p.start_minute, p.start_minute + p.length - 30, 30) AS minute
  ),
  taken AS (
    SELECT hour,
      SUM(times) FILTER (WHERE NOT blocked) AS booked,
      SUM(times) FILTER (WHERE NOT blocked AND NOT offered) AS booked_outside,
      SUM(times) FILTER (WHERE blocked AND offered) AS blocked_inside
    FROM halves
    GROUP BY 1
  )
  SELECT hour,
    COALESCE(booked, 0)::int AS booked,
    (COALESCE(half_hours, 0) + COALESCE(booked_outside, 0) - COALESCE(blocked_inside, 0))::int
      AS capacity
  FROM opening
  FULL JOIN taken USING (hour)
  -- A block outside the opening hours is neither: it must not add an empty hour to the chart
  WHERE half_hours IS NOT NULL OR booked > 0
  ORDER BY hour`;
