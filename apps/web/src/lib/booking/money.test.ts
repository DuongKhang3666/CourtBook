import type { Booking, BookingStatus, PaymentStatus } from '@courtbook/shared';
import { moneyLines } from './money';

const payment = (status: PaymentStatus, refundAmount = 0, amount = 54_000) =>
  ({ status, amount, refundAmount }) as Booking['payments'][number];

const lines = (status: BookingStatus, ...payments: Booking['payments']) =>
  moneyLines({ payments, payAtVenueAmount: 126_000 }, status).map((line) =>
    line.replace(/\s/g, ' '),
  );

it.each<[string, BookingStatus, Booking['payments'], string[]]>([
  ['holding, not paid', 'PENDING_PAYMENT', [], ['Chưa trả cọc.']],
  ['holding after a failed try', 'PENDING_PAYMENT', [payment('FAILED')], ['Chưa trả cọc.']],
  [
    'confirmed',
    'CONFIRMED',
    [payment('SUCCESS')],
    ['Đã trả cọc 54.000đ.', 'Còn trả tại sân 126.000đ.'],
  ],
  ['played', 'COMPLETED', [payment('SUCCESS')], ['Đã trả cọc 54.000đ.']],
  ['no-show', 'NO_SHOW', [payment('SUCCESS')], ['Không được hoàn 54.000đ tiền cọc.']],
  ['cancelled, 0%', 'CANCELLED', [payment('SUCCESS')], ['Không được hoàn 54.000đ tiền cọc.']],
  [
    'cancelled, 50% waiting',
    'CANCELLED',
    [payment('REFUND_PENDING', 27_000)],
    ['Không được hoàn 27.000đ tiền cọc.', 'Chờ hoàn 27.000đ.'],
  ],
  ['cancelled, all sent back', 'CANCELLED', [payment('REFUNDED', 54_000)], ['Đã hoàn 54.000đ.']],
  ['cancelled before paying', 'CANCELLED', [], ['Bạn chưa trả tiền cho đơn này.']],
  [
    'expired after a failed try',
    'EXPIRED',
    [payment('FAILED')],
    ['Bạn chưa trả tiền cho đơn này.'],
  ],
  [
    'holding, no answer from VNPay yet',
    'PENDING_PAYMENT',
    [payment('PENDING')],
    ['Chưa nhận được kết quả thanh toán từ VNPay.'],
  ],
  [
    'expired, no answer from VNPay',
    'EXPIRED',
    [payment('PENDING'), payment('FAILED')],
    ['Chưa nhận được kết quả thanh toán từ VNPay.'],
  ],
  ['money came too late', 'EXPIRED', [payment('REFUND_PENDING', 54_000)], ['Chờ hoàn 54.000đ.']],
  [
    'paid twice',
    'CONFIRMED',
    [payment('REFUND_PENDING', 54_000), payment('SUCCESS')],
    ['Đã trả cọc 54.000đ.', 'Còn trả tại sân 126.000đ.', 'Chờ hoàn 54.000đ.'],
  ],
])('%s', (_name, status, payments, expected) => {
  expect(lines(status, ...payments)).toEqual(expected);
});
