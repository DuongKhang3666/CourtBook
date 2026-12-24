// The two forms of the address of /payment/result:
// 1. as VNPay sends the customer back, with its signed `vnp_` parameters;
// 2. after that was read, only our own few: ?booking=…&txn=…
// The second one is what stays in the history, can be reloaded and goes through the login page.
import { idSchema } from '@courtbook/shared';

export type ReturnedBooking = {
  bookingId: string;
  txnRef: string | null;
  reportedPaid: boolean;
  /** The customer left VNPay on purpose, which reads differently from a failed payment */
  cancelledAtVnpay: boolean;
};

export type ResultAddress =
  | { step: 'none' }
  | { step: 'read'; cancelledAtVnpay: boolean }
  | ({ step: 'watch' } & ReturnedBooking);

/** VNPay's code for "the customer cancelled the transaction". */
const CANCELLED_BY_CUSTOMER = '24';

export function readResultAddress(params: URLSearchParams): ResultAddress {
  if ([...params.keys()].some((name) => name.startsWith('vnp_'))) {
    return {
      step: 'read',
      cancelledAtVnpay: params.get('vnp_ResponseCode') === CANCELLED_BY_CUSTOMER,
    };
  }
  // Anybody can type an address, and this one goes into the path of an API call
  const id = idSchema.safeParse(params.get('booking'));
  if (!id.success) return { step: 'none' };
  return {
    step: 'watch',
    bookingId: id.data,
    txnRef: params.get('txn'),
    reportedPaid: params.get('paid') === '1',
    cancelledAtVnpay: params.get('cancelled') === '1',
  };
}

export function watchHref({ bookingId, txnRef, reportedPaid, cancelledAtVnpay }: ReturnedBooking) {
  const params = new URLSearchParams({ booking: bookingId });
  if (txnRef) params.set('txn', txnRef);
  if (reportedPaid) params.set('paid', '1');
  if (cancelledAtVnpay) params.set('cancelled', '1');
  return `/payment/result?${params}`;
}
