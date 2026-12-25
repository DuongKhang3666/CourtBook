import { z } from 'zod';

/** Codes for general failures. Their messages are in the API exception filter and Zod pipe. */
export const GENERAL_ERROR_CODES = [
  'BAD_REQUEST',
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'PAYLOAD_TOO_LARGE',
  'TOO_MANY_REQUESTS',
  'INTERNAL_ERROR',
  'DATABASE_UNAVAILABLE',
] as const;

/** Codes for broken business rules, with the text shown to users (section 12.7). */
export const BUSINESS_ERROR_MESSAGES = {
  // Accounts. One message for both cases: it must not reveal whether an email is registered.
  INVALID_CREDENTIALS: 'Email hoặc mật khẩu chưa đúng.',
  EMAIL_TAKEN: 'Email này đã có tài khoản. Vui lòng đăng nhập.',
  ACCOUNT_DISABLED: 'Tài khoản của bạn đã bị khóa.',

  // Booking
  SLOT_TAKEN: 'Khung giờ này vừa có người đặt. Vui lòng chọn giờ khác.',
  PENDING_LIMIT_REACHED: 'Bạn đang giữ 2 chỗ. Thanh toán hoặc hủy một chỗ để đặt tiếp.',
  COURT_UNAVAILABLE: 'Sân này hiện không nhận đặt. Vui lòng chọn sân khác.',
  OUTSIDE_OPENING_HOURS: 'Khung giờ này nằm ngoài giờ mở cửa.',
  TIME_IN_PAST: 'Khung giờ này đã qua. Vui lòng chọn giờ khác.',
  TOO_FAR_AHEAD: 'Bạn chỉ đặt được trong 14 ngày tới.',
  PRICE_NOT_SET: 'Khung giờ này chưa có giá nên chưa đặt được.',
  HOLD_EXPIRED: 'Đã hết thời gian giữ chỗ. Vui lòng chọn giờ khác.',
  // The customer or the venue owner tries to cancel at or after the start time
  BOOKING_STARTED: 'Đã đến giờ chơi nên không hủy được đơn này.',

  // Payment. 503: the server has no VNPay account
  PAYMENT_UNAVAILABLE: 'Thanh toán online đang tạm ngưng. Vui lòng thử lại sau.',

  // The booking, payment or venue is not in a status that allows this action
  INVALID_STATUS: 'Trạng thái hiện tại không cho phép thao tác này. Vui lòng tải lại trang.',

  // Venue management
  PRICE_RULES_OVERLAP: 'Các khung giá đang chồng giờ nhau.',
} as const;

export type BusinessErrorCode = keyof typeof BUSINESS_ERROR_MESSAGES;
export type ErrorCode = (typeof GENERAL_ERROR_CODES)[number] | BusinessErrorCode;

/** Body of every failed request. `code` stays a string so that a new code never breaks a client. */
export const errorResponseSchema = z.object({
  code: z.string(),
  message: z.string(),
  details: z.record(z.string(), z.unknown()),
  requestId: z.string(),
});
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
