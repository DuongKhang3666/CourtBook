import { readResultAddress, watchHref } from './result-address';

const ID = '2b1f6f0e-8a1d-4a53-9f55-1c0f3f7f0a11';
const read = (search: string) => readResultAddress(new URLSearchParams(search));

it('reads what VNPay sends first, whatever else is there', () => {
  expect(read(`vnp_TxnRef=A1&vnp_ResponseCode=00&booking=${ID}`)).toEqual({
    step: 'read',
    cancelledAtVnpay: false,
  });
  expect(read('vnp_ResponseCode=24')).toEqual({ step: 'read', cancelledAtVnpay: true });
});

it('keeps only our own few parameters afterwards, and reads them back', () => {
  const returned = { bookingId: ID, txnRef: 'A1', reportedPaid: true, cancelledAtVnpay: false };
  const href = watchHref(returned);
  expect(href).toBe(`/payment/result?booking=${ID}&txn=A1&paid=1`);
  expect(read(href.split('?')[1]!)).toEqual({ step: 'watch', ...returned });
});

it.each(['', 'booking=abc', 'booking=../../auth/me', 'txn=A1'])(
  'has nothing to show for "%s"',
  (s) => {
    expect(read(s)).toEqual({ step: 'none' });
  },
);
