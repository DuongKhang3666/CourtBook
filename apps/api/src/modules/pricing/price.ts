import { DayType, SLOT_MINUTES, type PriceRule } from '@courtbook/shared';

// Pure price calculation (section 4). Booking a court must use these functions too, so that the
// grid, the quote and the stored amount can never disagree.

/** `date` is a calendar date in Vietnam (YYYY-MM-DD). The weekend is Saturday and Sunday. */
export function dayTypeOf(date: string): DayType {
  // Read as UTC midnight and ask for the UTC day, so the server time zone has no effect
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6 ? DayType.WEEKEND : DayType.WEEKDAY;
}

/** Price of the 30 minutes starting at `startMinute`, or null when no rule covers them. */
export function slotPrice(
  rules: readonly PriceRule[],
  dayType: DayType,
  startMinute: number,
): number | null {
  const rule = rules.find(
    (candidate) =>
      candidate.dayType === dayType &&
      candidate.startMinute <= startMinute &&
      startMinute < candidate.endMinute,
  );
  // Prices per hour are even, so half of one is a whole number of VND
  return rule ? (rule.pricePerHour * SLOT_MINUTES) / 60 : null;
}

/**
 * Price of `[startMinute, endMinute)`, slot by slot. Null when any slot has no price, because
 * such a range cannot be booked.
 */
export function priceRange(
  rules: readonly PriceRule[],
  dayType: DayType,
  startMinute: number,
  endMinute: number,
): { totalAmount: number; slots: { startMinute: number; price: number }[] } | null {
  const slots: { startMinute: number; price: number }[] = [];
  for (let minute = startMinute; minute < endMinute; minute += SLOT_MINUTES) {
    const price = slotPrice(rules, dayType, minute);
    if (price === null) return null;
    slots.push({ startMinute: minute, price });
  }
  return { totalAmount: slots.reduce((total, slot) => total + slot.price, 0), slots };
}
