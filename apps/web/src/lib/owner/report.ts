// The dashboard filter as it lives in the address, and the words for its figures. Every figure
// comes from the API; nothing here adds up money or bookings.
import { dateSchema, reportSummaryQuerySchema, type ReportSummaryQuery } from '@courtbook/shared';
import { addDays } from '@/lib/format';

const DEFAULT_DAYS = 30;

export type ReportFilter = { venueId: string; from: string; to: string };

export const defaultRange = (today: string) => ({
  from: addDays(today, 1 - DEFAULT_DAYS),
  to: today,
});

/** A missing date is the default one; an empty one was cleared by the user and is an error. */
export function reportFilterOf(
  params: { get(name: string): string | null },
  today: string,
): ReportFilter {
  const range = defaultRange(today);
  return {
    venueId: params.get('venue') ?? '',
    from: params.get('from') ?? range.from,
    to: params.get('to') ?? range.to,
  };
}

export function reportHref({ venueId, from, to }: ReportFilter, today: string) {
  const range = defaultRange(today);
  const isDefault = from === range.from && to === range.to;
  const query = new URLSearchParams({
    ...(venueId && { venue: venueId }),
    ...(!isDefault && { from, to }),
  }).toString();
  return `/owner/reports${query && `?${query}`}`;
}

export type ReportFilterErrors = Partial<Record<keyof ReportFilter, string>>;

/** What to ask the API, or what is wrong with each field. The check is the one of the API. */
export function checkReportFilter({
  venueId,
  from,
  to,
}: ReportFilter):
  { query: ReportSummaryQuery; errors?: never } | { errors: ReportFilterErrors; query?: never } {
  const result = reportSummaryQuerySchema.safeParse({ venueId, from, to });
  if (result.success) return { query: result.data };
  const errors: ReportFilterErrors = {};
  for (const { path, message } of result.error.issues) {
    errors[path[0] as keyof ReportFilter] ??= message;
  }
  // The schema also compares the dates when one of them is no date, and then blames the other one
  const isDate = (date: string) => dateSchema.safeParse(date).success;
  if (!isDate(from) && isDate(to)) delete errors.to;
  return { errors };
}

const oneDecimal = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });

/** 0.4512 -> "45,1%" */
export const formatRate = (rate: number) => `${oneDecimal.format(rate * 100)}%`;

/** "25/12/2026": a report can span two years */
export const formatFullDate = (date: string) =>
  `${date.slice(8)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;

const direction = (difference: number) => (difference > 0 ? 'Tăng' : 'Giảm');

/** Revenue or number of bookings against the period before. */
export function compareAmounts(current: number, previous: number) {
  if (current === previous) return 'Bằng kỳ trước';
  // Nothing to divide by
  if (previous === 0) return 'Kỳ trước là 0, không tính được phần trăm';
  const percent = oneDecimal.format((Math.abs(current - previous) / previous) * 100);
  if (percent === '0') return 'Gần bằng kỳ trước';
  return `${direction(current - previous)} ${percent}% so với kỳ trước`;
}

/** Two rates differ by percentage points: "from 40% to 50%" is 10 points, not 25%. */
export function compareRates(current: number | null, previous: number | null) {
  if (previous === null) return 'Kỳ trước không có giờ nào mở, không so sánh được';
  if (current === null) return 'Không so sánh được';
  const points = oneDecimal.format(Math.abs(current - previous) * 100);
  if (points === '0') return 'Gần bằng kỳ trước';
  return `${direction(current - previous)} ${points} điểm phần trăm so với kỳ trước`;
}

/** The top of a value axis: a round number whose half is round too. */
export function axisTop(largest: number) {
  if (largest <= 0) return 0;
  const unit = 10 ** Math.floor(Math.log10(largest));
  return [1, 2, 4, 5, 10].find((step) => step * unit >= largest)! * unit;
}
