'use client';

import { Select } from '@/components/ui/select';
import { bookableDates } from '@/lib/booking/dates';
import { dayAndMonth, formatDate } from '@/lib/format';

// Short, so that it fits in half the width of a 360px phone
const dateLabel = (date: string, index: number) =>
  index === 0
    ? `Nay ${dayAndMonth(date)}`
    : index === 1
      ? `Mai ${dayAndMonth(date)}`
      : formatDate(date);

export function DateSelect({ today, selected = '' }: { today: string; selected?: string }) {
  return (
    <Select
      id="search-date"
      name="date"
      defaultValue={selected}
      // Told to ChooseDate: a day the visitor picked stays
      onChange={(event) => {
        event.currentTarget.dataset.touched = 'true';
      }}
    >
      <option value="">Mọi ngày</option>
      {bookableDates(today).map((date, index) => (
        <option key={date} value={date}>
          {dateLabel(date, index)}
        </option>
      ))}
    </Select>
  );
}
