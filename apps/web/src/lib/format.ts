// How money, times and dates look in the product (spec 12.7), and what "today" means.
// Dates are `YYYY-MM-DD` strings in Vietnam time, so they never depend on the clock settings of
// the server or of the visitor's device.
import { APP_TIME_ZONE } from '@courtbook/shared';

const money = new Intl.NumberFormat('vi-VN');
/** 180000 -> "180.000đ" */
export const formatMoney = (amount: number) => `${money.format(amount)}đ`;

const pad = (value: number) => String(value).padStart(2, '0');
/** Minutes from midnight: 1110 -> "18:30" */
export const formatMinute = (minute: number) =>
  `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;

export const telHref = (phone: string) => `tel:${phone.replace(/\s/g, '')}`;

// "en-CA" writes dates as YYYY-MM-DD
const vietnamDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: APP_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
export const todayInVietnam = (now = new Date()) => vietnamDate.format(now);

// Calendar arithmetic only, so UTC is used on both sides and no time zone can shift the day
const asUtc = (date: string) => new Date(`${date}T00:00:00Z`);

export function addDays(date: string, days: number) {
  const result = asUtc(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
export const weekdayName = (date: string) => WEEKDAYS[asUtc(date).getUTCDay()]!;
/** "24/12" */
export const dayAndMonth = (date: string) => `${date.slice(8)}/${date.slice(5, 7)}`;
/** "T5 24/12" */
// A no-break space, so that "T6" never ends a line with "25/12" on the next one
export const formatDate = (date: string) => `${weekdayName(date)}\u00a0${dayAndMonth(date)}`;

/** "hôm nay, T5 24/12", "ngày mai, T6 25/12" or "T7 26/12" */
export function formatDateFromToday(date: string, today: string) {
  if (date === today) return `hôm nay, ${formatDate(date)}`;
  if (date === addDays(today, 1)) return `ngày mai, ${formatDate(date)}`;
  return formatDate(date);
}

/** The day as a label of its own: "Ngày mai, T7 26/12". Never put the word "Ngày" in front. */
export const dayTitle = (date: string, today: string) =>
  formatDateFromToday(date, today).replace(/^./, (first) => first.toUpperCase());

const compact = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
/** For a narrow grid cell: 60000 -> "60k", 1250000 -> "1,25tr". Never the only place a price is. */
export function formatShortMoney(amount: number) {
  if (amount < 1000) return `${amount}đ`;
  if (amount < 1_000_000) return `${compact.format(amount / 1000)}k`;
  return `${compact.format(amount / 1_000_000)}tr`;
}

/** 90 -> "1,5 giờ" */
export const formatDuration = (minutes: number) => `${compact.format(minutes / 60)} giờ`;

const vietnamClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: APP_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** The day and the minute of that day in Vietnam, for a timestamp from the API. */
export function vietnamMoment(instant: string | number) {
  const at = new Date(instant);
  const [hours, minutes] = vietnamClock.format(at).split(':').map(Number);
  return { date: todayInVietnam(at), minute: hours! * 60 + minutes! };
}

/** "18:00 T4 23/12" */
export function formatDeadline(instant: string | number) {
  const { date, minute } = vietnamMoment(instant);
  return `${formatMinute(minute)} ${formatDate(date)}`;
}

/** Minutes from midnight: "18:00–19:30" */
export const formatTimeRangeOfDay = (startMinute: number, endMinute: number) =>
  `${formatMinute(startMinute)}–${formatMinute(endMinute)}`;

/** "18:00–19:30". A booking never crosses midnight, so an end at midnight reads "24:00". */
export function formatTimeRange(startAt: string, endAt: string) {
  const start = vietnamMoment(startAt).minute;
  const length = (Date.parse(endAt) - Date.parse(startAt)) / 60_000;
  return formatTimeRangeOfDay(start, start + length);
}
