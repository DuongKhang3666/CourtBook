'use client';

import { Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useTransition } from 'react';
import { SubmitButton } from '@/components/form/submit-button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { bookableDates } from '@/lib/booking/dates';
import { dayAndMonth, formatDate } from '@/lib/format';
import { parseVenueFilters, venuesHref, type VenueFilters } from '@/lib/venues/filters';
import { SPORT_LABELS } from '@/lib/venues/sports';

// Short, so that it fits in half the width of a 360px phone
const dateLabel = (date: string, index: number) =>
  index === 0
    ? `Nay ${dayAndMonth(date)}`
    : index === 1
      ? `Mai ${dayAndMonth(date)}`
      : formatDate(date);

/**
 * Sends the visitor to /venues with the filters in the URL. It is an ordinary GET form, so it also
 * works before JavaScript has loaded. With JavaScript it navigates without a reload and leaves
 * empty filters out of the URL.
 */
export function SearchForm({
  today,
  filters,
  withName = false,
  districtId,
  districtField,
}: {
  today: string;
  filters: Partial<VenueFilters>;
  /** The list page can also search by name */
  withName?: boolean;
  /** Must match the id of the select inside `districtField` */
  districtId: string;
  /** A Server Component, because the districts come from the API */
  districtField: React.ReactNode;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const form = useRef<HTMLFormElement>(null);

  // Fields changed while a search was still loading. The answer of that search must not undo it.
  const editedWhilePending = useRef(new Set<string>());

  // The inputs are uncontrolled, so after Back or "clear filters" they are set from the URL here.
  // Rebuilding the form instead would throw away the keyboard focus after every search.
  const { q = '', sport = '', district = '', date = '' } = filters;
  useEffect(() => {
    for (const [name, value] of Object.entries({ q, sport, district, date })) {
      const field = form.current?.elements.namedItem(name);
      if (field && !editedWhilePending.current.has(name)) {
        (field as HTMLInputElement | HTMLSelectElement).value = value;
      }
    }
    editedWhilePending.current.clear();
  }, [q, sport, district, date]);

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    editedWhilePending.current.clear();
    const values = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    const next = venuesHref(parseVenueFilters(values, today).filters);
    startTransition(() => router.push(next));
  }

  return (
    <form
      ref={form}
      action="/venues"
      role="search"
      aria-label="Tìm cơ sở"
      onSubmit={onSubmit}
      onInput={(event) => {
        if (pending) editedWhilePending.current.add((event.target as HTMLInputElement).name);
      }}
      className={`grid grid-cols-2 gap-3 rounded-lg border border-court-cover bg-card p-3 md:items-end md:p-4 ${
        withName
          ? 'md:grid-cols-4 lg:grid-cols-[1.4fr_1.3fr_1fr_1fr_auto]'
          : 'md:grid-cols-[1.4fr_1fr_1fr_auto]'
      }`}
    >
      {withName && (
        <Field label="Tên cơ sở" htmlFor="search-q" className="col-span-2 md:col-span-1">
          <Input
            id="search-q"
            name="q"
            type="search"
            maxLength={100}
            defaultValue={q}
            autoComplete="off"
          />
        </Field>
      )}
      {/* District names are long, so on a phone they get a row of their own. The order on screen is
          the order in the HTML, so the Tab key moves the way the eye does */}
      <Field label="Khu vực" htmlFor={districtId} className="col-span-2 md:col-span-1">
        {districtField}
      </Field>
      <Field label="Môn" htmlFor="search-sport">
        <Select id="search-sport" name="sport" defaultValue={sport}>
          <option value="">Tất cả môn</option>
          {Object.entries(SPORT_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Ngày" htmlFor="search-date">
        <Select id="search-date" name="date" defaultValue={date}>
          <option value="">Mọi ngày</option>
          {bookableDates(today).map((date, index) => (
            <option key={date} value={date}>
              {dateLabel(date, index)}
            </option>
          ))}
        </Select>
      </Field>
      <div className={`col-span-2 ${withName ? 'md:col-span-4 lg:col-span-1' : 'md:col-span-1'}`}>
        <SubmitButton pending={pending} pendingLabel="Đang tìm…">
          <Search aria-hidden="true" strokeWidth={1.75} />
          Tìm sân
        </SubmitButton>
      </div>
    </form>
  );
}

function Field({
  label,
  htmlFor,
  className = '',
  children,
}: {
  label: string;
  htmlFor: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <label htmlFor={htmlFor} className="type-caption font-medium">
        {label}
      </label>
      {children}
    </div>
  );
}
