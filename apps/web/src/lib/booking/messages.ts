// What the booking screens say. One place, so the same event is always told in the same words.
import { formatMinute } from '@/lib/format';
import type { UrlProblem } from './params';
import type { Notice, Selection } from './selection';

export const URL_PROBLEMS: Record<UrlProblem, string> = {
  DATE: 'Ngày trong đường dẫn không còn đặt được nên đang hiện hôm nay. Giờ đi kèm đã được bỏ, bạn chọn lại nhé.',
  HOURS: 'Giờ trong đường dẫn nằm ngoài giờ mở cửa nên đã được bỏ. Bạn chọn lại nhé.',
};

/** Why a tap did not do the obvious thing (spec 12.3). `selection` is what is selected now. */
export function noticeText(notice: Notice, selection: Selection | null) {
  switch (notice.kind) {
    case 'TOO_LONG':
      return 'Mỗi lần đặt tối đa 4 giờ nên lựa chọn cũ được giữ nguyên.';
    case 'TOO_SHORT':
      return 'Mỗi lần đặt ít nhất 1 giờ. Bấm Bỏ chọn nếu muốn chọn lại.';
    case 'GAP':
      return `Ở giữa có giờ không đặt được nên đã chọn lại từ ${formatMinute(
        selection?.startMinute ?? notice.minute,
      )}.`;
    case 'NOT_FREE': {
      const time = formatMinute(notice.minute);
      return {
        BOOKED: `Giờ ${time} đã có người đặt.`,
        HELD: `Giờ ${time} đang có người giữ để thanh toán, có thể trống lại sau ít phút.`,
        YOURS: `Bạn đang giữ giờ ${time}, chưa trả cọc.`,
        TOO_SHORT: `Khoảng trống lúc ${time} chưa đủ 1 giờ nên không đặt được.`,
        PAST: `Giờ ${time} đã qua.`,
        CLOSED: `Sân không mở lúc ${time}.`,
        NO_PRICE: `Giờ ${time} chưa có giá nên chưa đặt được.`,
      }[notice.state];
    }
  }
}
