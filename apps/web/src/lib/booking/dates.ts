import { MAX_ADVANCE_DAYS } from '@courtbook/shared';
import { addDays } from '@/lib/format';

/** The days a customer can pick: today and the days after it, MAX_ADVANCE_DAYS in total. */
export const bookableDates = (today: string) =>
  Array.from({ length: MAX_ADVANCE_DAYS }, (_, index) => addDays(today, index));
