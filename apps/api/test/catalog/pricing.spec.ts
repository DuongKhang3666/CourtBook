import type { PriceRule } from '@courtbook/shared';
import { dayTypeOf, priceRange, slotPrice } from '../../src/modules/pricing/price';

const rules: PriceRule[] = [
  { dayType: 'WEEKDAY', startMinute: 360, endMinute: 1020, pricePerHour: 80_000 },
  { dayType: 'WEEKDAY', startMinute: 1020, endMinute: 1320, pricePerHour: 120_000 },
  { dayType: 'WEEKEND', startMinute: 360, endMinute: 1320, pricePerHour: 150_000 },
];

describe('dayTypeOf', () => {
  it.each([
    ['2027-01-15', 'WEEKDAY'], // Friday
    ['2027-01-16', 'WEEKEND'], // Saturday
    ['2027-01-17', 'WEEKEND'], // Sunday
    ['2027-01-18', 'WEEKDAY'], // Monday
  ])('%s is %s', (date, dayType) => expect(dayTypeOf(date)).toBe(dayType));
});

describe('priceRange', () => {
  it('matches the example of section 4: 16:30-18:00 costs 160.000', () => {
    expect(priceRange(rules, 'WEEKDAY', 990, 1080)).toEqual({
      totalAmount: 160_000,
      slots: [
        { startMinute: 990, price: 40_000 },
        { startMinute: 1020, price: 60_000 },
        { startMinute: 1050, price: 60_000 },
      ],
    });
  });

  it('uses the weekend rules on a weekend', () => {
    expect(priceRange(rules, 'WEEKEND', 990, 1080)?.totalAmount).toBe(225_000);
  });

  it('has no price as soon as one slot has none', () => {
    expect(priceRange(rules, 'WEEKDAY', 1290, 1350)).toBeNull();
    expect(priceRange(rules, 'WEEKDAY', 330, 390)).toBeNull();
  });

  it('gives a rule its start but not its end', () => {
    expect(slotPrice(rules, 'WEEKDAY', 990)).toBe(40_000);
    expect(slotPrice(rules, 'WEEKDAY', 1020)).toBe(60_000);
    expect(slotPrice(rules, 'WEEKDAY', 1320)).toBeNull();
  });
});
