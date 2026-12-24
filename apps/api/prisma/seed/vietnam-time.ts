// Vietnam is always 7 hours ahead of UTC, without daylight saving time, so plain arithmetic is
// enough. Days are counted from 1 January 1970, like in most calendar calculations.

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;
const OFFSET_MS = 7 * HOUR_MS;

/** Which day it is in Vietnam. At 00:30 in Vietnam it is still the day before in UTC. */
export const dayNumberOf = (time: Date) => Math.floor((time.getTime() + OFFSET_MS) / DAY_MS);

/** The moment when the clocks in Vietnam show this minute of this day. */
export const momentOf = (dayNumber: number, minute = 0) =>
  new Date(dayNumber * DAY_MS - OFFSET_MS + minute * MINUTE_MS);

/** YYYY-MM-DD */
export const dateOf = (dayNumber: number) =>
  new Date(dayNumber * DAY_MS).toISOString().slice(0, 10);

/** 1 January 1970 was a Thursday, so day 2 was a Saturday and day 3 a Sunday. */
export const dayTypeOf = (dayNumber: number) =>
  dayNumber % 7 === 2 || dayNumber % 7 === 3 ? 'WEEKEND' : 'WEEKDAY';

/** 0 to 23 */
export const hourOf = (time: Date) => new Date(time.getTime() + OFFSET_MS).getUTCHours();
