import type { DayType, OwnerCourt, PriceRule, Sport } from '@courtbook/shared';

type CourtRow = { id: string; name: string; sport: Sport; isActive: boolean };

/** "Sân 2" before "Sân 10", which the database would sort the other way round. */
export function sortCourts<T extends { id: string; name: string }>(courts: readonly T[]): T[] {
  return [...courts].sort(
    (a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true }) || a.id.localeCompare(b.id),
  );
}

export const priceRuleSelect = {
  dayType: true,
  startMinute: true,
  endMinute: true,
  pricePerHour: true,
} as const;

const dayOrder: Record<DayType, number> = { WEEKDAY: 0, WEEKEND: 1 };

/** The owner's view of a court, ready for `ownerCourtSchema`. */
export function toOwnerCourt(court: CourtRow & { priceRules: PriceRule[] }): OwnerCourt {
  return {
    id: court.id,
    name: court.name,
    sport: court.sport,
    isActive: court.isActive,
    priceRules: [...court.priceRules].sort(
      (a, b) => dayOrder[a.dayType] - dayOrder[b.dayType] || a.startMinute - b.startMinute,
    ),
  };
}
