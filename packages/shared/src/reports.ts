import { z } from 'zod';
import { MAX_REPORT_DAYS } from './constants';
import {
  dateRangeError,
  dateSchema,
  idSchema,
  dateRangeTooLongError,
  isDateRangeValid,
  isDateRangeWithin,
  moneySchema,
  optionalQuery,
} from './fields';

/** GET /owner/reports/summary. Both dates are included. Without `venueId`: all venues of the owner. */
export const reportSummaryQuerySchema = z
  .object({ venueId: optionalQuery(idSchema), from: dateSchema, to: dateSchema })
  .refine(isDateRangeValid, dateRangeError)
  .refine(isDateRangeWithin(MAX_REPORT_DAYS), dateRangeTooLongError(MAX_REPORT_DAYS));
export type ReportSummaryQuery = z.infer<typeof reportSummaryQuerySchema>;

/** 0.75 means 75%. Null when there was no bookable time, because dividing by zero has no answer. */
const occupancyRateSchema = z.number().min(0).nullable();

/** The three figures of the dashboard. Formulas: section 8 of PROJECT_SPEC.md. */
const reportFiguresSchema = z.object({
  // Not dateSchema: the previous period may start before the first year a request can ask for
  from: z.iso.date(),
  to: z.iso.date(),
  /** Includes the part paid at the venue, not only the deposits. */
  revenue: moneySchema,
  /** ONLINE and WALK_IN bookings that are CONFIRMED, COMPLETED or NO_SHOW. */
  bookingCount: z.int().min(0),
  occupancyRate: occupancyRateSchema,
});

export const reportSummaryResponseSchema = reportFiguresSchema.extend({
  /** Same number of days, ending the day before `from`. */
  previousPeriod: reportFiguresSchema,
  /** One entry per day, including days without revenue. */
  revenueByDay: z.array(z.object({ date: dateSchema, revenue: moneySchema })),
  /** `hour` 18 means 18:00-19:00. */
  occupancyByHour: z.array(
    z.object({ hour: z.int().min(0).max(23), occupancyRate: occupancyRateSchema }),
  ),
});
export type ReportSummaryResponse = z.infer<typeof reportSummaryResponseSchema>;
