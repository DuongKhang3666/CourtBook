import {
  DEPOSIT_PERCENT_BELOW_THRESHOLD,
  DEPOSIT_PERCENT_FROM_THRESHOLD,
  DEPOSIT_ROUNDING,
  DEPOSIT_THRESHOLD_PER_HOUR,
  REFUND_TIERS,
  SLOT_MINUTES,
} from '@courtbook/shared';
import type { DayType } from '../../src/generated/prisma/client';

// The money rules of section 4, written separately from the API on purpose. If both give the same
// numbers, a mistake in one of them would have shown.

export type PriceRule = {
  dayType: DayType;
  startMinute: number;
  endMinute: number;
  pricePerHour: number;
};

/** Adds up the price of every 30-minute slot. */
export function priceOf(
  rules: PriceRule[],
  dayType: DayType,
  startMinute: number,
  endMinute: number,
): number {
  let total = 0;
  for (let slot = startMinute; slot < endMinute; slot += SLOT_MINUTES) {
    const rule = rules.find(
      (rule) => rule.dayType === dayType && rule.startMinute <= slot && slot < rule.endMinute,
    );
    if (!rule) throw new Error(`No ${dayType} price at minute ${slot}`);
    total += rule.pricePerHour / 2;
  }
  return total;
}

export function depositOf(totalAmount: number, minutes: number): number {
  // total / hours >= threshold, multiplied out so that nothing has to be divided
  const isExpensive = totalAmount * 60 >= DEPOSIT_THRESHOLD_PER_HOUR * minutes;
  const percent = isExpensive ? DEPOSIT_PERCENT_FROM_THRESHOLD : DEPOSIT_PERCENT_BELOW_THRESHOLD;
  const rounded = Math.ceil((totalAmount * percent) / (100 * DEPOSIT_ROUNDING)) * DEPOSIT_ROUNDING;
  return Math.min(rounded, totalAmount);
}

/** Percentage of the deposit that a customer gets back. */
export function refundPercentOf(startAt: Date, cancelledAt: Date): number {
  const hoursLeft = (startAt.getTime() - cancelledAt.getTime()) / 3_600_000;
  return REFUND_TIERS.find((tier) => hoursLeft >= tier.minHoursBefore)?.percent ?? 0;
}
