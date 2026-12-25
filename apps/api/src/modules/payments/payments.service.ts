import {
  BookingStatus,
  vnpayCallbackSchema,
  type CreatePaymentResponse,
  type VnpayReturnResponse,
} from '@courtbook/shared';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ENV, type Env } from '../../common/config/env';
import { AppException } from '../../common/errors/app.exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { foundOrThrow } from '../auth/ownership';
import { refused } from '../bookings/booking-errors';
import { statusAt } from '../bookings/booking-rules';
import { bookingTransaction, lockBooking } from '../bookings/booking-transaction';
import { codesOf, hashSecretOf, isPaid, payloadOf, paymentUrlOf, vnpayConfigOf } from './vnpay';
import { hasValidSignature } from './vnpay-signature';

/**
 * No link in the last minute of a hold. Choosing a bank, typing the card and the OTP takes longer
 * than that, so the customer would only see the page of VNPay time out.
 */
const MIN_TIME_TO_PAY_MS = 60_000;

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** One attempt to pay the deposit. Trying again makes a new payment with a new number. */
  createLink(userId: string, bookingId: string, ipAddress: string): Promise<CreatePaymentResponse> {
    const vnpay = vnpayConfigOf(this.env);

    return bookingTransaction(this.prisma, async (tx) => {
      foundOrThrow(
        await tx.booking.findFirst({ where: { id: bookingId, userId }, select: { id: true } }),
      );
      // Nobody can cancel the booking or add another payment while this one is created
      await lockBooking(tx, bookingId);
      const now = new Date();
      const booking = await tx.booking.findUniqueOrThrow({
        where: { id: bookingId },
        include: { _count: { select: { payments: true } } },
      });

      const status = statusAt(booking, now);
      if (status === BookingStatus.EXPIRED) throw refused('HOLD_EXPIRED');
      if (status !== BookingStatus.PENDING_PAYMENT) throw refused('INVALID_STATUS');
      const expiresAt = booking.holdExpiresAt!;
      if (expiresAt.getTime() - now.getTime() < MIN_TIME_TO_PAY_MS) {
        throw new AppException(
          'HOLD_EXPIRED',
          'Còn chưa đầy 1 phút giữ chỗ nên không kịp thanh toán. Vui lòng đặt lại sau ít phút.',
          HttpStatus.CONFLICT,
        );
      }

      const payment = await tx.payment.create({
        data: {
          bookingId,
          // Booking codes all have the same length, so two bookings never share a number
          txnRef: `${booking.code}${booking._count.payments + 1}`,
          amount: booking.depositAmount,
          createdAt: now,
        },
      });
      return {
        paymentId: payment.id,
        txnRef: payment.txnRef,
        paymentUrl: paymentUrlOf(vnpay, {
          txnRef: payment.txnRef,
          amount: payment.amount,
          orderInfo: `Tien coc don ${booking.code}`,
          ipAddress,
          createdAt: now,
          expiresAt,
        }),
        expiresAt: expiresAt.toISOString(),
      };
    });
  }

  /**
   * For the page the browser returns to. It only reads: the customer can open this address again
   * at any time, and the IPN may come before or after it.
   */
  async readReturn(rawQuery: string): Promise<VnpayReturnResponse> {
    const params = new URLSearchParams(rawQuery);
    const isSigned = hasValidSignature(params, hashSecretOf(this.env));
    const callback = vnpayCallbackSchema.safeParse(payloadOf(params));
    if (!isSigned || !callback.success) {
      return { signatureValid: isSigned, reportedSuccess: false, bookingId: null, txnRef: null };
    }
    const txnRef = callback.data.vnp_TxnRef;
    const payment = await this.prisma.payment.findUnique({
      where: { txnRef },
      select: { bookingId: true },
    });
    return {
      signatureValid: true,
      reportedSuccess: isPaid(codesOf(callback.data)),
      bookingId: payment?.bookingId ?? null,
      txnRef,
    };
  }
}
