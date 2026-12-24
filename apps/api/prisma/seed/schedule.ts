import { MAX_BOOKING_MINUTES, MIN_BOOKING_MINUTES, SLOT_MINUTES } from '@courtbook/shared';
import { type DemoCourt, type DemoVenue, ACTIVE_VENUES } from './demo-data';
import { createRandom, type Random } from './random';
import { dayNumberOf, dayTypeOf, dateOf } from './vietnam-time';

// First half of the bookings: which courts are taken at which times. Nothing about people or money.

export const DAYS_BACK = 30;
export const DAYS_AHEAD = 7;

/**
 * - REGULAR: a group that plays every day at 18:00, so the busy hours are never empty
 * - HELD: somebody is paying for it right now
 * - BLOCK: closed by the owner for repairs
 * - OPEN: anything else, becomes an online or a walk-in booking
 * - FREE: kept empty on purpose. Only used while building, never part of the result.
 */
export type SlotKind = 'REGULAR' | 'HELD' | 'BLOCK' | 'OPEN' | 'FREE';

export type TakenSlot = {
  kind: SlotKind;
  venue: DemoVenue;
  court: DemoCourt;
  dayNumber: number;
  startMinute: number;
  endMinute: number;
};

const MORNING_REPAIR = { startMinute: 9 * 60, endMinute: 12 * 60 };
const AFTERNOON_REPAIR = { startMinute: 13 * 60, endMinute: 15 * 60 };
const REGULAR_TIME = { startMinute: 18 * 60, endMinute: 19.5 * 60 };
/** Two customers are paying right now, at the first two venues. */
const HELD_COUNT = 2;
const HELD_TIME = { startMinute: 19 * 60, endMinute: 20.5 * 60 };
const QUIET_TIME = { startMinute: 19 * 60, endMinute: 21 * 60 };

/** Mostly 1 to 2 hours, sometimes up to 4. */
const LENGTHS = [60, 60, 60, 90, 90, 90, 90, 120, 120, 120, 120, 150, 180, 240];

/** The chance that a booking starts in a free half hour. */
function demandAt(minute: number, isWeekend: boolean): number {
  const hour = minute / 60;
  if (hour < 7) return 0.25;
  if (hour < 11) return isWeekend ? 0.3 : 0.1;
  if (hour < 14) return isWeekend ? 0.1 : 0.05;
  if (hour < 17) return isWeekend ? 0.25 : 0.1;
  if (hour < 21) return 0.5;
  return 0.12;
}

/** Days ahead are emptier the further away they are, because people have not booked them yet. */
function howFull(daysFromToday: number): number {
  return daysFromToday < 0 ? 1 : 0.5 - 0.05 * daysFromToday;
}

export function buildSchedule(now: Date): TakenSlot[] {
  const today = dayNumberOf(now);
  const slots: TakenSlot[] = [];

  for (let offset = -DAYS_BACK; offset <= DAYS_AHEAD; offset++) {
    const dayNumber = today + offset;
    // One sequence per date: a day in the past keeps its schedule when the seed runs again later
    const random = createRandom(`schedule ${dateOf(dayNumber)}`);

    ACTIVE_VENUES.forEach((venue, venueIndex) => {
      venue.courts.forEach((court, courtIndex) => {
        const reserved = reservedTimes(venueIndex, courtIndex, venue.courts.length, {
          dayNumber,
          offset,
        });
        const taken = [...reserved, ...fillGaps(venue, reserved, dayNumber, offset, random)].filter(
          (time) => time.kind !== 'FREE',
        );
        taken.sort((a, b) => a.startMinute - b.startMinute);
        slots.push(...taken.map((time) => ({ ...time, venue, court, dayNumber })));
      });
    });
  }
  return slots;
}

type TimeOnCourt = Pick<TakenSlot, 'kind' | 'startMinute' | 'endMinute'>;

/** Things the demo must always show do not depend on luck. */
function reservedTimes(
  venueIndex: number,
  courtIndex: number,
  courtCount: number,
  { dayNumber, offset }: { dayNumber: number; offset: number },
): TimeOnCourt[] {
  const times: TimeOnCourt[] = [];

  // Every venue repairs one court every 4 days, a different one each time
  const repairNumber = Math.floor(dayNumber / 4);
  if (dayNumber % 4 === venueIndex && repairNumber % courtCount === courtIndex) {
    times.push({ kind: 'BLOCK', ...(repairNumber % 2 ? MORNING_REPAIR : AFTERNOON_REPAIR) });
  }

  // The regular group moves to the next court every day. Counting from its court gives three
  // different ones, because every venue has at least three.
  const fromRegular = (courtIndex - (dayNumber % courtCount) + courtCount) % courtCount;
  if (fromRegular === 0) times.push({ kind: 'REGULAR', ...REGULAR_TIME });
  if (fromRegular === 1 && offset === 1 && venueIndex < HELD_COUNT) {
    times.push({ kind: 'HELD', ...HELD_TIME });
  }
  // Tonight and tomorrow a visitor must still find a good time
  if (fromRegular === 2 && (offset === 0 || offset === 1)) {
    times.push({ kind: 'FREE', ...QUIET_TIME });
  }
  return times;
}

/** Walks through the day and lets bookings start at random in the time that is still free. */
function fillGaps(
  venue: DemoVenue,
  reserved: TimeOnCourt[],
  dayNumber: number,
  offset: number,
  random: Random,
): TimeOnCourt[] {
  const isWeekend = dayTypeOf(dayNumber) === 'WEEKEND';
  const times: TimeOnCourt[] = [];
  let minute = venue.openMinute;

  while (minute + MIN_BOOKING_MINUTES <= venue.closeMinute) {
    const current = reserved.find((time) => time.startMinute <= minute && minute < time.endMinute);
    if (current) {
      minute = current.endMinute;
      continue;
    }
    if (!random.chance(demandAt(minute, isWeekend) * howFull(offset))) {
      minute += SLOT_MINUTES;
      continue;
    }
    const nextReserved = reserved.map((time) => time.startMinute).filter((start) => start > minute);
    const freeMinutes = Math.min(venue.closeMinute, ...nextReserved) - minute;
    const length = Math.min(random.pick(LENGTHS), freeMinutes, MAX_BOOKING_MINUTES);
    if (length < MIN_BOOKING_MINUTES) {
      minute += SLOT_MINUTES;
      continue;
    }
    times.push({ kind: 'OPEN', startMinute: minute, endMinute: minute + length });
    minute += length;
  }
  return times;
}
