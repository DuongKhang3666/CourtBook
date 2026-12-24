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
 * Booked and bookable half hours per hour of the day. Each row of `open` or `taken` is one half
 * hour of one court, so that a booking can never be more than the time it is compared with.
 *
 * - A court is in service when it is switched on in an approved venue, or when it was booked in
 *   the period. So a court that has since been switched off keeps its history.
 * - It offers the current opening hours, from the day it was added. Earlier times and hours are
 *   not stored.
 * - A booked half hour is always capacity, also outside today's opening hours.
 * - A blocked half hour is not.
 */
export const hourlyOccupancySql = (scope: ReportScope, from: string, to: string) => Prisma.sql`
  WITH taken AS (
    SELECT b.court_id, half.starts, b.source = 'BLOCK' AS blocked
    FROM venues v
    JOIN courts c ON c.venue_id = v.id
    JOIN bookings b ON b.court_id = c.id
    CROSS JOIN LATERAL generate_series(
      ${localStart},
      (b.end_at AT TIME ZONE ${APP_TIME_ZONE}) - interval '30 minutes',
      interval '30 minutes'
    ) AS half(starts)
    WHERE ${venuesOf(scope)} AND ${playedBetween(from, to)} AND b.status IN ${BOOKED}
  ), open AS (
    SELECT c.id AS court_id, day + make_interval(mins => minute) AS starts
    FROM venues v
    JOIN courts c ON c.venue_id = v.id
    CROSS JOIN generate_series(${from}::date::timestamp, ${to}::date::timestamp, '1 day') AS day
    CROSS JOIN generate_series(v.open_minute, v.close_minute - 30, 30) AS minute
    WHERE ${venuesOf(scope)}
      AND ((c.is_active AND v.status = 'ACTIVE')
        OR c.id IN (SELECT court_id FROM taken WHERE NOT blocked))
      AND day >= (c.created_at AT TIME ZONE ${APP_TIME_ZONE})::date
  )
  SELECT extract(hour FROM starts)::int AS hour,
    (COUNT(*) FILTER (WHERE NOT taken.blocked))::int AS booked,
    (COUNT(*) FILTER (WHERE taken.blocked IS NOT TRUE))::int AS capacity
  FROM open FULL JOIN taken USING (court_id, starts)
  -- A block outside the opening hours is neither: it must not add an empty hour to the chart
  WHERE open.court_id IS NOT NULL OR NOT taken.blocked
  GROUP BY 1
  ORDER BY 1`;
