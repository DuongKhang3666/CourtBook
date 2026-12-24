// Calendar arithmetic on "YYYY-MM-DD" dates. UTC has no daylight saving, so a day is 24 hours.

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type Period = { from: string; to: string };

const addDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * MS_PER_DAY).toISOString().slice(0, 10);

/** Every date from `from` to `to`, both included. */
export function datesOf({ from, to }: Period): string[] {
  const length = (Date.parse(to) - Date.parse(from)) / MS_PER_DAY + 1;
  return Array.from({ length }, (_, index) => addDays(from, index));
}

/** Just as many days, ending the day before `from`. */
export function previousPeriodOf(period: Period): Period {
  return { from: addDays(period.from, -datesOf(period).length), to: addDays(period.from, -1) };
}
