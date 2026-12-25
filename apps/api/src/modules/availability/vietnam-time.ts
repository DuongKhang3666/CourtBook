import { APP_UTC_OFFSET, MAX_ADVANCE_DAYS } from '@courtbook/shared';

// Dates are "YYYY-MM-DD" calendar dates in Vietnam, times are minutes from 00:00 there.
// Nothing here depends on the time zone of the server.

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;

/** The moment that is `minute` minutes after midnight of `date`. 1440 is the next midnight. */
export function instantOf(date: string, minute: number): Date {
  return new Date(Date.parse(`${date}T00:00:00${APP_UTC_OFFSET}`) + minute * MS_PER_MINUTE);
}

/** The clock on the wall in Vietnam, as YYYY-MM-DDTHH:mm:ss.sssZ. The Z is wrong, drop it. */
function vietnamClockOf(instant: Date): string {
  const offset = instantOf('1970-01-01', 0).getTime();
  return new Date(instant.getTime() - offset).toISOString();
}

/** The date in Vietnam at this moment. At 18:00 UTC it is already the next day there. */
export const vietnamDateOf = (instant: Date) => vietnamClockOf(instant).slice(0, 10);

/** Date and time in Vietnam as yyyyMMddHHmmss, the format VNPay uses. */
export const vietnamTimestampOf = (instant: Date) =>
  vietnamClockOf(instant).replace(/\D/g, '').slice(0, 14);

/** Today and the next days, 14 unless said otherwise. */
export function isBookableDate(
  date: string,
  now: Date,
  maxAdvanceDays: number = MAX_ADVANCE_DAYS,
): boolean {
  const today = vietnamDateOf(now);
  const last = new Date(Date.parse(today) + maxAdvanceDays * MS_PER_DAY).toISOString().slice(0, 10);
  // YYYY-MM-DD strings sort in date order
  return date >= today && date <= last;
}
