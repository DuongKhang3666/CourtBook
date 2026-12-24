// What the booking screens say. One place, so the same event is always told in the same words.
import type { UrlProblem } from './params';

export const URL_PROBLEMS: Record<UrlProblem, string> = {
  DATE: 'Ngày trong đường dẫn không còn đặt được nên đang hiện hôm nay. Giờ đi kèm đã được bỏ, bạn chọn lại nhé.',
  HOURS: 'Giờ trong đường dẫn nằm ngoài giờ mở cửa nên đã được bỏ. Bạn chọn lại nhé.',
};
