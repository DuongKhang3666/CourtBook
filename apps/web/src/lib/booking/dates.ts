import { MAX_ADVANCE_DAYS } from '@courtbook/shared';
import { addDays } from '@/lib/format';

/**
 * The days a customer can pick: today and the MAX_ADVANCE_DAYS days after it. The API accepts the
 * same range.
 */
export const bookableDates = (today: string) =>
  Array.from({ length: MAX_ADVANCE_DAYS + 1 }, (_, index) => addDays(today, index));
