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
  .date({ error: ({ input }) => (input ? 'Ngày không hợp lệ.' : 'Vui lòng chọn ngày.') })
  .refine((date) => date >= '2000-01-01' && date <= '2100-12-31', 'Ngày không hợp lệ.');

/** A moment in time in a response, as produced by `date.toISOString()`. */
export const instantSchema = z.iso.datetime();

/** Integer VND. */
export const moneySchema = z.int().min(0);

// An empty number input arrives as undefined, null or NaN depending on the form
const isMissingNumber = (input: unknown) => input == null || Number.isNaN(input);

/** Minutes from 00:00, on the 30-minute grid. 1440 is the end of the day. */
export const minuteSchema = z
  .int({
    error: ({ input }) => (isMissingNumber(input) ? 'Vui lòng chọn giờ.' : 'Giờ không hợp lệ.'),
  })
  .min(0, 'Giờ không hợp lệ.')
  .max(MINUTES_PER_DAY, 'Giờ không hợp lệ.')
  .multipleOf(SLOT_MINUTES, 'Giờ phải rơi vào phút 00 hoặc 30.');

/** Even, so that half an hour still costs a whole number of VND. */
export const pricePerHourSchema = z
  .int({
    error: ({ input }) =>
      isMissingNumber(input) ? 'Vui lòng nhập giá.' : 'Giá phải là số nguyên.',
  })
  .min(1, 'Giá phải lớn hơn 0.')
  .max(MAX_PRICE_PER_HOUR, 'Giá quá lớn.')
  .multipleOf(2, 'Giá mỗi giờ phải là số chẵn.');

const BAD_CHARACTER_MESSAGE = 'Nội dung có ký tự không dùng được. Vui lòng xóa và gõ lại.';

/**
 * The minimum for every string in a request: PostgreSQL cannot store the NUL character and would
 * answer with an error 500. For text that other people will read, use `textSchema`,
 * `multilineTextSchema` or `optionalTextSchema` instead.
 */
export const inputStringSchema = (missingMessage?: string) =>
  z.string(missingMessage).refine((value) => !value.includes('\0'), BAD_CHARACTER_MESSAGE);

// \p{Cc} is every control character, including the line break. \p{Zl} and \p{Zp} are two more line
// breaks. \p{Bidi_Control} turns the direction of text around, so "abc" can be shown as "cba".
const SINGLE_LINE = /^[^\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]*$/u;
// The same for a text area, where line breaks and tabs are normal
const MULTI_LINE = /^(?:[\n\r\t]|[^\p{Cc}\p{Bidi_Control}])*$/u;

// A character that leaves something on the screen: not a space, not a lone accent, and not one of
// the characters that are invisible by design, such as the zero-width space U+200B
const VISIBLE = /[^\s\p{C}\p{Z}\p{M}\p{Default_Ignorable_Code_Point}]/u;

/**
 * `normalize()` stores one form of Vietnamese. "ế" can be one character or an "e" with two marks:
 * both look the same, but a search for one would not find the other.
 */
const cleanText = (missingMessage: string, maxLength: number, allowed: RegExp) =>
  z
    .string(missingMessage)
    .normalize()
    .trim()
    .max(maxLength, `Tối đa ${maxLength} ký tự.`)
    .regex(allowed, BAD_CHARACTER_MESSAGE);

/** Lowercase, because the database only accepts lowercase emails. */
export const emailSchema = z
  .string('Vui lòng nhập email.')
  .trim()
  .toLowerCase()
  .min(1, 'Vui lòng nhập email.')
  // The pipe stops at the first problem, so an empty input gets one message, not two
  .pipe(z.email('Email chưa đúng định dạng.').max(254, 'Email quá dài.'));

/** "+84 912 345 678", "0912.345.678" and "(0912) 345-678" are all 0912345678. */
const normalizePhone = (value: string) =>
  value
    // Numbers copied from a contact list can also carry invisible direction marks
    .replace(/[\s.()\p{Pd}\p{Bidi_Control}]/gu, '')
    // Country code. Numbers without it start with 0, so a leading 84 cannot mean anything else.
    .replace(/^\+?840?/, '0');

/** Vietnamese mobile or landline number. Accepts the usual ways to write it, returns only digits. */
export const phoneSchema = z
  .string('Vui lòng nhập số điện thoại.')
  .overwrite(normalizePhone)
  .min(1, 'Vui lòng nhập số điện thoại.')
  .pipe(z.string().regex(/^0\d{9,10}$/, 'Số điện thoại gồm 10 hoặc 11 chữ số, bắt đầu bằng 0.'));

/** For a phone input that may stay empty: a form sends '' instead of leaving the field out. */
export const optionalPhoneSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  phoneSchema.optional(),
);

/** Required text on one line, such as a name. `missingMessage` should say which field is empty. */
export const textSchema = (maxLength: number, missingMessage: string) =>
  cleanText(missingMessage, maxLength, SINGLE_LINE).regex(VISIBLE, missingMessage);

/** Like `textSchema`, for a text area. */
export const multilineTextSchema = (maxLength: number, missingMessage: string) =>
  cleanText(missingMessage, maxLength, MULTI_LINE).regex(VISIBLE, missingMessage);

/** Text area that may stay empty. */
export const optionalTextSchema = (maxLength: number) =>
  cleanText('Vui lòng nhập nội dung.', maxLength, MULTI_LINE);

export const noteSchema = optionalTextSchema(500);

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

type DateRange = { from: string; to: string };

// Zod also checks the range when one of the dates is wrong. That input already has its own message,
// and comparing it would add a second one that makes no sense.
const hasWrongDate = ({ from, to }: DateRange) =>
  !dateSchema.safeParse(from).success || !dateSchema.safeParse(to).success;

/** `YYYY-MM-DD` strings sort in date order, so they can be compared as text. */
export const isDateRangeValid = (range: DateRange) => hasWrongDate(range) || range.from <= range.to;
export const dateRangeError = {
  path: ['to'],
  error: 'Ngày kết thúc không được trước ngày bắt đầu.',
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Both dates count: from 1 to 31 December is 31 days. */
export const isDateRangeWithin = (maxDays: number) => (range: DateRange) =>
  hasWrongDate(range) ||
  (Date.parse(range.to) - Date.parse(range.from)) / MS_PER_DAY + 1 <= maxDays;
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
