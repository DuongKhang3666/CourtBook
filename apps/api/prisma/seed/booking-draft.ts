import { HOLD_MINUTES } from '@courtbook/shared';
import type { Booking, Payment } from '../../src/generated/prisma/client';
import { ADMIN, type DemoUser } from './demo-data';
import { demoId } from './ids';
import type { Random } from './random';
import { depositOf } from './rules';
import { HOUR_MS, MINUTE_MS } from './vietnam-time';

/** The admin needs up to 2 days for a refund, so newer ones are still waiting. */
const REFUND_WAIT_MS = 48 * HOUR_MS;

/**
 * One booking while the seed is writing its story. Every method is something that happens in real
 * life and updates all columns that belong together. Times are milliseconds, like `Date.now()`.
 */
export class BookingDraft {
  constructor(
    readonly booking: Booking,
    private readonly payments: Payment[],
    private readonly random: Random,
    /** Today 00:00 in Vietnam. The stories end here. */
    private readonly today: number,
  ) {}

  /** A customer reserves the slot online and has 10 minutes to pay the deposit. */
  holdFor(customer: DemoUser, createdAt: number) {
    const { startAt, endAt, totalAmount } = this.booking;
    Object.assign(this.booking, {
      source: 'ONLINE',
      status: 'PENDING_PAYMENT',
      userId: customer.id,
      createdById: customer.id,
      customerName: customer.fullName,
      customerPhone: customer.phone,
      depositAmount: depositOf(totalAmount, (endAt.getTime() - startAt.getTime()) / MINUTE_MS),
      createdAt: new Date(createdAt),
      updatedAt: new Date(createdAt),
      holdExpiresAt: new Date(createdAt + HOLD_MINUTES * MINUTE_MS),
    } satisfies Partial<Booking>);
  }

  /** Opens the VNPay page. Without an answer from VNPay the payment stays PENDING. */
  openPayment(createdAt: number): Payment {
    const attempt = this.payments.filter((other) => other.bookingId === this.booking.id).length + 1;
    const payment: Payment = {
      id: demoId('payment', this.payments.length + 1),
      bookingId: this.booking.id,
      // A new reference for every attempt
      txnRef: `${this.booking.code}${attempt}`,
      amount: this.booking.depositAmount,
      status: 'PENDING',
      providerTxnNo: null,
      responseCode: null,
      transactionStatus: null,
      refundAmount: 0,
      paidAt: null,
      refundedAt: null,
      refundedById: null,
      createdAt: new Date(createdAt),
      updatedAt: new Date(createdAt),
    };
    this.payments.push(payment);
    return payment;
  }

  /** Takes one minute, unless VNPay answers later. */
  pay(createdAt: number, paidAt = createdAt + MINUTE_MS): Payment {
    return Object.assign(this.openPayment(createdAt), {
      status: 'SUCCESS',
      responseCode: '00',
      transactionStatus: '00',
      providerTxnNo: `14${this.random.between(100_000, 999_999)}`,
      paidAt: new Date(paidAt),
      updatedAt: new Date(paidAt),
    } satisfies Partial<Payment>);
  }

  failToPay(createdAt: number) {
    Object.assign(this.openPayment(createdAt), {
      status: 'FAILED',
      // Codes of VNPay: cancelled by the customer, or not enough money
      responseCode: this.random.pick(['24', '51']),
      transactionStatus: '02',
      updatedAt: new Date(createdAt + MINUTE_MS),
    } satisfies Partial<Payment>);
  }

  /** VNPay takes the money but suspects fraud, so the booking is not confirmed. */
  payUnderSuspicion(createdAt: number) {
    const paidAt = createdAt + MINUTE_MS;
    const payment = this.pay(createdAt, paidAt);
    payment.transactionStatus = '07';
    this.refund(payment, 100, paidAt);
  }

  refund(payment: Payment, percent: number, requestedAt: number) {
    // Nothing to give back: the payment stays SUCCESS and the venue keeps the deposit
    if (percent === 0) return;

    payment.refundAmount = (payment.amount * percent) / 100;
    payment.status = 'REFUND_PENDING';
    payment.updatedAt = new Date(requestedAt);
    if (requestedAt + REFUND_WAIT_MS <= this.today) {
      payment.status = 'REFUNDED';
      payment.refundedAt = this.random.time(
        requestedAt + 3 * HOUR_MS,
        requestedAt + REFUND_WAIT_MS,
      );
      payment.refundedById = ADMIN.id;
      payment.updatedAt = payment.refundedAt;
    }
  }

  cancel(cancelledAt: number, cancelledById: string, cancelReason: string | null) {
    this.changeStatus('CANCELLED', cancelledAt);
    this.booking.cancelledAt = new Date(cancelledAt);
    this.booking.cancelledById = cancelledById;
    this.booking.cancelReason = cancelReason;
  }

  expire() {
    this.changeStatus('EXPIRED', this.booking.holdExpiresAt!.getTime());
  }

  miss() {
    this.changeStatus('NO_SHOW', this.booking.startAt.getTime() + 30 * MINUTE_MS);
  }

  /** Nothing special happened: played if it is in the past, still to come from today on. */
  keep() {
    const endAt = this.booking.endAt.getTime();
    if (endAt <= this.today) this.changeStatus('COMPLETED', endAt);
    else this.changeStatus('CONFIRMED', this.booking.updatedAt.getTime());
  }

  private changeStatus(status: Booking['status'], changedAt: number) {
    this.booking.status = status;
    this.booking.updatedAt = new Date(changedAt);
  }
}
