import type { Booking, PaymentStatus } from '@courtbook/shared';
import { cancelErrorMessage, cancelledSummary, cancelWording } from './cancel';

const booking = (...payments: [PaymentStatus, number?][]) => ({
  payments: payments.map(
    ([status, refundAmount = 0]) =>
      ({ status, amount: 54_000, refundAmount }) as Booking['payments'][number],
  ),
});
const plain = (text: string) => text.replace(/\s/g, ' ');

it.each<[string, ReturnType<typeof booking>, number, number, string, string]>([
  ['not paid', booking(), 100, 0, 'chưa trả cọc', 'Hủy đơn'],
  ['all back', booking(['SUCCESS']), 100, 54_000, '100% của 54.000đ', 'Hủy đơn, nhận lại 54.000đ'],
  ['half back', booking(['SUCCESS']), 50, 27_000, '50% của 54.000đ', 'Hủy đơn, nhận lại 27.000đ'],
  ['nothing back', booking(['SUCCESS']), 0, 0, 'chưa đầy 6 giờ', 'Hủy đơn, mất cọc 54.000đ'],
])('%s', (_name, value, refundPercent, refundAmount, text, button) => {
  const wording = cancelWording(value, { refundPercent, refundAmount });
  expect(plain(wording.lines.join(' '))).toContain(text);
  expect(plain(wording.confirm)).toBe(button);
});

it('warns about money that is still on its way only when an attempt is open', () => {
  const cancellation = { refundPercent: 100, refundAmount: 0 };
  expect(cancelWording(booking(['PENDING']), cancellation).lines).toHaveLength(2);
  expect(cancelWording(booking(['FAILED']), cancellation).lines).toHaveLength(1);
});

it.each<[ReturnType<typeof booking>, string]>([
  [booking(['REFUND_PENDING', 27_000]), 'Đã hủy đơn. Bạn được hoàn 27.000đ.'],
  [booking(['SUCCESS']), 'Đã hủy đơn. 54.000đ tiền cọc không được hoàn lại.'],
  [booking(), 'Đã hủy đơn.'],
])('tells the result from the answer of the API', (value, text) => {
  expect(plain(cancelledSummary(value))).toBe(text);
});

it('names why it could not be cancelled', () => {
  expect(cancelErrorMessage({ code: 'BOOKING_STARTED', message: '' })).toContain('giờ chơi');
  expect(cancelErrorMessage({ code: 'INVALID_STATUS', message: '' })).toContain('không còn hủy');
  expect(cancelErrorMessage({ code: 'INTERNAL_ERROR', message: 'Lỗi mạng.' })).toContain(
    'bấm lại cũng an toàn. Lỗi mạng.',
  );
});
