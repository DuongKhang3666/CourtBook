// What to say and do when "Giữ chỗ" fails, for every error code of the contract
import { BUSINESS_ERROR_MESSAGES } from '@courtbook/shared';
import type { ApiError } from '@/lib/api/error';

export type HoldProblem = {
  message: string;
  /** Where the customer can go from here */
  link?: 'MY_BOOKINGS' | 'LOGIN';
  /** The chosen time is no good any more */
  dropSelection?: boolean;
  /** The venue itself changed (hours, courts): load the page again, not only the grid */
  reloadVenue?: boolean;
  /**
   * The slot may be held by this very request. Pressing again is safe (the API answers with the
   * hold that exists), so the grid is not refreshed: it would show the hour as taken and remove
   * the button.
   */
  mayBeHeld?: boolean;
};

export function holdProblem(error: ApiError): HoldProblem {
  switch (error.code) {
    case 'SLOT_TAKEN':
    case 'TIME_IN_PAST':
    case 'PRICE_NOT_SET':
    case 'TOO_FAR_AHEAD':
      return { message: BUSINESS_ERROR_MESSAGES[error.code], dropSelection: true };
    case 'COURT_UNAVAILABLE':
    case 'OUTSIDE_OPENING_HOURS':
      return {
        message: BUSINESS_ERROR_MESSAGES[error.code],
        dropSelection: true,
        reloadVenue: true,
      };
    case 'PENDING_LIMIT_REACHED':
      return { message: BUSINESS_ERROR_MESSAGES.PENDING_LIMIT_REACHED, link: 'MY_BOOKINGS' };
    case 'UNAUTHORIZED':
      return {
        message: 'Phiên đăng nhập đã hết. Đăng nhập lại để giữ chỗ, lựa chọn của bạn vẫn còn.',
        link: 'LOGIN',
      };
    case 'FORBIDDEN':
      return { message: 'Tài khoản này không đặt sân được. Hãy dùng tài khoản khách đặt sân.' };
    case 'TOO_MANY_REQUESTS':
      return { message: 'Bạn thao tác quá nhanh. Đợi một chút rồi bấm Giữ chỗ lại.' };
    // Two cases share this code: an overloaded server that saved nothing, and a database that was
    // lost, perhaps right at the commit. The text has to be true for both
    case 'DATABASE_UNAVAILABLE':
      return {
        message:
          'Hệ thống đang bận nên chưa xác nhận được việc giữ chỗ. Đợi vài giây rồi bấm Giữ chỗ lại: nếu chỗ đã được giữ, bạn nhận lại đúng đơn đó, không bị giữ hai lần.',
        link: 'MY_BOOKINGS',
        mayBeHeld: true,
      };
  }
  // No answer, or a broken one: the request may have arrived, so "it failed" could be a lie
  if (error.status === 0 || error.status >= 500 || error.code === 'INVALID_RESPONSE') {
    return {
      message:
        'Không nhận được phản hồi nên chưa rõ chỗ đã được giữ hay chưa. Xem Đơn của tôi trước khi bấm Giữ chỗ lại.',
      link: 'MY_BOOKINGS',
      mayBeHeld: true,
    };
  }
  return { message: error.message };
}
