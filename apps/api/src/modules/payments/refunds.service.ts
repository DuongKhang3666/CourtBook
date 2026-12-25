import {
  PaymentStatus,
  type AdminRefund,
  type AdminRefundListQuery,
  type AdminRefundListResponse,
  type RefundStatus,
} from '@courtbook/shared';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import { foundOrThrow } from '../auth/ownership';
import { refused } from '../bookings/booking-errors';

const REFUND_STATUSES: RefundStatus[] = [PaymentStatus.REFUND_PENDING, PaymentStatus.REFUNDED];

const refundInclude = {
  booking: {
    select: {
      id: true,
      code: true,
      status: true,
      startAt: true,
      endAt: true,
      court: { select: { name: true, venue: { select: { name: true } } } },
      // Listed one by one: the password hash must never be loaded here
      user: { select: { id: true, fullName: true, email: true, phone: true } },
    },
  },
  refundedBy: { select: { fullName: true } },
} satisfies Prisma.PaymentInclude;

type RefundRow = Prisma.PaymentGetPayload<{ include: typeof refundInclude }>;

function toAdminRefund({ id, booking, ...payment }: RefundRow): AdminRefund {
  const { court, user, ...bookingFields } = booking;
  return {
    ...payment,
    paymentId: id,
    status: payment.status as RefundStatus, // both queries below only return these two
    paidAt: payment.paidAt?.toISOString() ?? null,
    refundedAt: payment.refundedAt?.toISOString() ?? null,
    refundedBy: payment.refundedBy?.fullName ?? null,
    booking: {
      ...bookingFields,
      startAt: booking.startAt.toISOString(),
      endAt: booking.endAt.toISOString(),
      courtName: court.name,
      venueName: court.venue.name,
    },
    // Only ONLINE bookings have payments, and those always have a user (bookings_online_has_user)
    customer: user!,
  };
}

/**
 * The first version does not call the refund API of VNPay. An admin sends the money back by hand
 * and then marks the payment here.
 */
@Injectable()
export class RefundsService {
  private readonly logger = new Logger(RefundsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Those still to do first, and among them the oldest payment. */
  async list({ status, page, limit }: AdminRefundListQuery): Promise<AdminRefundListResponse> {
    const where: Prisma.PaymentWhereInput = { status: status ?? { in: REFUND_STATUSES } };
    const [rows, total] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        include: refundInclude,
        // PostgreSQL sorts an enum in the order it was declared: REFUND_PENDING, then REFUNDED
        orderBy: [{ status: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        skip: Math.min((page - 1) * limit, Number.MAX_SAFE_INTEGER),
        take: limit,
      }),
      this.prisma.payment.count({ where }),
    ]);
    return { items: rows.map(toAdminRefund), page, limit, total };
  }

  async complete(adminId: string, paymentId: string): Promise<AdminRefund> {
    // The status is part of the WHERE, so checking and changing are one step: of two admins
    // clicking at once only the first one writes, and `refundedAt` stays as it was
    const { count } = await this.prisma.payment.updateMany({
      where: { id: paymentId, status: PaymentStatus.REFUND_PENDING },
      data: { status: PaymentStatus.REFUNDED, refundedAt: new Date() },
    });
    // There is no column for who did it, so at least the log knows
    if (count > 0) this.logger.log(`Refund of payment ${paymentId} completed by admin ${adminId}`);

    const payment = foundOrThrow(
      await this.prisma.payment.findUnique({ where: { id: paymentId }, include: refundInclude }),
    );
    if (payment.status !== PaymentStatus.REFUNDED) throw refused('INVALID_STATUS');
    return toAdminRefund(payment);
  }
}
