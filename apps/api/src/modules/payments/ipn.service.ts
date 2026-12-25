import {
  BookingStatus,
  PaymentStatus,
  vnpayCallbackSchema,
  type VnpayCallback,
  type VnpayIpnResponse,
} from '@courtbook/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ENV, type Env } from '../../common/config/env';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { Booking, Payment, Prisma } from '../../generated/prisma/client';
import { EXCLUSION_VIOLATION, postgresCodeOf } from '../bookings/booking-errors';
import { statusAt } from '../bookings/booking-rules';
import {
  bookingTransaction,
  expireOverdueHolds,
  lockBooking,
  lockCourt,
  lockPayment,
} from '../bookings/booking-transaction';
import { codesOf, hashSecretOf, isPaid, isPaidButSuspected, payloadOf } from './vnpay';
import { hasValidSignature } from './vnpay-signature';

type RspCode = VnpayIpnResponse['RspCode'];

/** VNPay stops calling after 00 and 02. After the others it tries again, up to 10 times. */
const MESSAGES: Record<RspCode, string> = {
  '00': 'Confirm Success',
  '01': 'Order not found',
  '02': 'Order already confirmed',
  '04': 'Invalid amount',
  '97': 'Invalid signature',
  '99': 'Unknown error',
};

/**
 * The address is public, so anybody can call it as often as they like. These limits keep strangers
 * from filling the database. VNPay itself needs at most 10 calls per payment.
 */
const MAX_EVENTS_PER_PAYMENT = 20;
const MAX_UNMATCHED_EVENTS_PER_DAY = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

/** What is known about a call so far. Saved in `payment_events` at the end, whatever happened. */
type Call = { payload: Record<string, string>; isSigned: boolean; paymentId: string | null };

/** The server of VNPay reports the result of a payment here. Nothing else confirms a booking. */
@Injectable()
export class IpnService {
  private readonly logger = new Logger(IpnService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Never throws: VNPay needs a RspCode, also when something is broken here. */
  async handle(rawQuery: string): Promise<VnpayIpnResponse> {
    const call: Call = { payload: {}, isSigned: false, paymentId: null };
    let code: RspCode = '99';
    try {
      code = await this.process(rawQuery, call);
    } catch (error) {
      // The transaction was rolled back. 99 makes VNPay call again in 5 minutes.
      this.logger.error(`Could not process the IPN for ${txnRefOf(call)}`);
      this.logger.error(error);
    }
    await this.saveEvent(call, code);
    return { RspCode: code, Message: MESSAGES[code] };
  }

  private async process(rawQuery: string, call: Call): Promise<RspCode> {
    const params = new URLSearchParams(rawQuery);
    call.payload = payloadOf(params); // first, so that it is saved whatever fails after this
    call.isSigned = hasValidSignature(params, hashSecretOf(this.env));
    if (!call.isSigned) return '97';
    // Our own payment links are signed with the same secret. They stop here: no response code.
    const callback = vnpayCallbackSchema.safeParse(call.payload);
    if (!callback.success) return '99';

    const payment = await this.prisma.payment.findUnique({
      where: { txnRef: callback.data.vnp_TxnRef },
      select: { id: true, bookingId: true, booking: { select: { courtId: true } } },
    });
    if (!payment) return '01';
    call.paymentId = payment.id;

    return bookingTransaction(this.prisma, async (tx) => {
      // The same order as in the other flows. Locking the court makes this wait for customers who
      // are booking it right now, for a cancellation and for other calls about this booking. The
      // other two locks are for code that changes a payment or a booking without the court.
      await lockCourt(tx, payment.booking.courtId);
      await lockPayment(tx, payment.id);
      await lockBooking(tx, payment.bookingId);
      return this.settle(tx, payment.id, callback.data, new Date());
    });
  }

  /** Steps 3 to 7 of section 6.2 of the spec. Reads everything again, now that it is locked. */
  private async settle(
    tx: Prisma.TransactionClient,
    paymentId: string,
    callback: VnpayCallback,
    now: Date,
  ): Promise<RspCode> {
    const payment = await tx.payment.findUniqueOrThrow({
      where: { id: paymentId },
      include: { booking: { include: { payments: true } } },
    });
    if (Number(callback.vnp_Amount) !== payment.amount * 100) return '04';

    const codes = codesOf(callback);
    const tookMoney = isPaid(codes) || isPaidButSuspected(codes);
    // VNPay may report a failure first and the money later. Then the money counts. The other way
    // round nothing changes, and a payment that is settled with money never changes either.
    const isOpen =
      payment.status === PaymentStatus.PENDING ||
      (payment.status === PaymentStatus.FAILED && tookMoney);
    if (!isOpen) return '02';

    // Without a confirmation the booking stays as it is. A hold keeps its slot until it ends, so
    // the customer can try again.
    let result: Prisma.PaymentUpdateInput;
    if (!tookMoney) {
      result = { status: PaymentStatus.FAILED };
    } else if (isPaid(codes) && (await this.confirm(tx, payment.booking, now))) {
      result = { status: PaymentStatus.SUCCESS, paidAt: now };
    } else {
      // The money was taken but cannot pay for the booking. An admin sends all of it back.
      result = {
        status: PaymentStatus.REFUND_PENDING,
        paidAt: now,
        refundAmount: payment.amount,
      };
    }
    await tx.payment.update({
      where: { id: paymentId },
      data: {
        ...result,
        ...codes, // with the status, so they always belong to the call that decided it
        providerTxnNo: callback.vnp_TransactionNo,
      },
    });
    return '00';
  }

  /** Returns false when the money has to go back. */
  private async confirm(
    tx: Prisma.TransactionClient,
    booking: Booking & { payments: Payment[] },
    now: Date,
  ): Promise<boolean> {
    // Paid twice, for example in two browser tabs. The database allows one SUCCESS per booking.
    if (booking.payments.some(({ status }) => status === PaymentStatus.SUCCESS)) return false;

    // By the clock, not by the stored status: the job that writes EXPIRED may be late
    const status = statusAt(booking, now);
    const isLate = status === BookingStatus.EXPIRED && booking.startAt > now;
    if (status !== BookingStatus.PENDING_PAYMENT && !isLate) return false;

    if (isLate) await expireOverdueHolds(tx, booking, now);
    // After an error PostgreSQL refuses everything else in a transaction. Going back to the
    // savepoint undoes only the refused update, so that the payment can still be saved.
    await tx.$executeRaw`SAVEPOINT confirm_booking`;
    try {
      await tx.booking.update({
        where: { id: booking.id },
        data: { status: BookingStatus.CONFIRMED },
      });
      return true;
    } catch (error) {
      // bookings_no_overlap: somebody else has booked the slot since the hold ended
      if (postgresCodeOf(error) !== EXCLUSION_VIOLATION) throw error;
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT confirm_booking`;
      return false;
    }
  }

  /** Outside the transaction above, so that a call is also on record when that was rolled back. */
  private async saveEvent(call: Call, resultCode: RspCode) {
    const { payload, isSigned, paymentId } = call;
    try {
      const now = new Date();
      // Unsigned calls are counted apart, so that they cannot use up the room of real ones
      const [similar, max] = paymentId
        ? [{ paymentId }, MAX_EVENTS_PER_PAYMENT]
        : [
            {
              paymentId,
              signatureValid: isSigned,
              receivedAt: { gt: new Date(now.getTime() - DAY_MS) },
            },
            MAX_UNMATCHED_EVENTS_PER_DAY,
          ];
      if ((await this.prisma.paymentEvent.count({ where: similar })) >= max) return;

      await this.prisma.paymentEvent.create({
        data: {
          paymentId,
          rawPayload: withoutNul(payload),
          signatureValid: isSigned,
          resultCode,
          receivedAt: now,
        },
      });
      // No payload in the log: it contains the signature
      this.logger.log(`Answered ${resultCode} for ${paymentId ?? 'an unknown payment'}`);
    } catch (error) {
      // The payment itself is already settled, so this must not change the answer
      this.logger.error(`Could not save the IPN for ${txnRefOf(call)}, answered ${resultCode}`);
      this.logger.error(error);
    }
  }
}

/**
 * For the log, to find the payment when the database is down. Anybody can send this text, so only
 * letters and digits are kept, and not too many: a line break could fake another line of the log.
 */
const txnRefOf = ({ payload }: Call) =>
  payload.vnp_TxnRef?.replace(/[^A-Za-z0-9]/g, '').slice(0, 40) || 'an unknown payment';

/** PostgreSQL cannot store the character NUL (%00) in jsonb. */
const withoutNul = (payload: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(payload).map((entry) => entry.map((text) => text.replaceAll('\0', ''))),
  ) as Record<string, string>;
