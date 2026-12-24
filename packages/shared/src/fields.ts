import { z } from 'zod';
import { MAX_PRICE_PER_HOUR, MINUTES_PER_DAY, SLOT_MINUTES } from './constants';

// Building blocks reused by the request and response schemas

export const idSchema = z.uuid('Mã không hợp lệ.');

/** For routes with an id in the path, such as `/bookings/:id`. */
export const idParamSchema = z.object({ id: idSchema });

/**
 * A calendar date in Vietnam in a request, `YYYY-MM-DD`. Rejects dates that do not exist, like
 * 2026-02-30, and years far away, because PostgreSQL fails on years like 0000.
 */
export const dateSchema = z.iso
  .date('Ngày không hợp lệ.')
  .refine((date) => date >= '2000-01-01' && date <= '2100-12-31', 'Ngày không hợp lệ.');

/** A moment in time in a response, as produced by `date.toISOString()`. */
export const instantSchema = z.iso.datetime();

/** Integer VND. */
export const moneySchema = z.int().min(0);

/** Minutes from 00:00, on the 30-minute grid. 1440 is the end of the day. */
export const minuteSchema = z
  .int('Giờ không hợp lệ.')
  .min(0, 'Giờ không hợp lệ.')
  .max(MINUTES_PER_DAY, 'Giờ không hợp lệ.')
  .multipleOf(SLOT_MINUTES, 'Giờ phải rơi vào phút 00 hoặc 30.');

/** Even, so that half an hour still costs a whole number of VND. */
export const pricePerHourSchema = z
  .int('Giá phải là số nguyên.')
  .min(1, 'Giá phải lớn hơn 0.')
  .max(MAX_PRICE_PER_HOUR, 'Giá quá lớn.')
  .multipleOf(2, 'Giá mỗi giờ phải là số chẵn.');

/**
 * Text typed by a user. Use it instead of `z.string()` in every request: PostgreSQL cannot store
 * the NUL character and would answer with an error 500.
 */
export const inputStringSchema = (missingMessage = 'Vui lòng nhập nội dung.') =>
  z
    .string(missingMessage)
    .refine((value) => !value.includes('\0'), 'Nội dung có ký tự không hợp lệ.');

/** Lowercase, because the database only accepts lowercase emails. */
export const emailSchema = z
  .string('Vui lòng nhập email.')
  .trim()
  .toLowerCase()
  .pipe(z.email('Email chưa đúng định dạng.').max(254, 'Email quá dài.'));

/** Vietnamese mobile or landline number, digits only. */
export const phoneSchema = z
  .string('Vui lòng nhập số điện thoại.')
  .trim()
  .regex(/^0\d{9,10}$/, 'Số điện thoại gồm 10 hoặc 11 chữ số, bắt đầu bằng 0.');

/** Required text. Spaces alone do not count. */
export const textSchema = (maxLength: number) =>
  inputStringSchema()
    .trim()
    .min(1, 'Vui lòng nhập nội dung.')
    .max(maxLength, `Tối đa ${maxLength} ký tự.`);

export const noteSchema = inputStringSchema().trim().max(500, 'Tối đa 500 ký tự.');

/** Treats an empty query parameter (`?district=`) as missing. */
export const optionalQuery = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

/** `?page=&limit=`. Query values arrive as text, so they are converted to numbers. */
export const pageQuerySchema = z.object({
  page: z.preprocess((value) => value || undefined, z.coerce.number().int().min(1).default(1)),
  limit: z.preprocess(
    (value) => value || undefined,
    z.coerce.number().int().min(1).max(50).default(20),
  ),
});

/** One page of a list. `total` counts the items of all pages. */
export const pageSchema = <T extends z.ZodType>(item: T) =>
  z.object({
    items: z.array(item),
    page: z.int().min(1),
    limit: z.int().min(1),
    total: z.int().min(0),
  });

// Rules that compare two fields. Usage: `.refine(isMinuteRangeValid, minuteRangeError)`.
// `path` tells the form which input to show the message next to.

/** `YYYY-MM-DD` strings sort in date order, so they can be compared as text. */
export const isDateRangeValid = (range: { from: string; to: string }) => range.from <= range.to;
export const dateRangeError = {
  path: ['to'],
  error: 'Ngày kết thúc không được trước ngày bắt đầu.',
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Both dates count: from 1 to 31 December is 31 days. */
export const isDateRangeWithin =
  (maxDays: number) =>
  ({ from, to }: { from: string; to: string }) =>
    (Date.parse(to) - Date.parse(from)) / MS_PER_DAY + 1 <= maxDays;
export const dateRangeTooLongError = (maxDays: number) => ({
  path: ['to'],
  error: `Chỉ xem được tối đa ${maxDays} ngày mỗi lần.`,
});

export const isMinuteRangeValid = (range: { startMinute: number; endMinute: number }) =>
  range.startMinute < range.endMinute;
export const minuteRangeError = {
  path: ['endMinute'],
  error: 'Giờ kết thúc phải sau giờ bắt đầu.',
};
