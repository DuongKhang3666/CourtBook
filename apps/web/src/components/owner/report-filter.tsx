'use client';

// Venue and dates of the whole page. They are sent into the address together, by the button.
import type { OwnerVenueListResponse } from '@courtbook/shared';
import { useEffect, useRef, useState } from 'react';
import { Field } from '@/components/form/field';
import { TextField } from '@/components/form/text-field';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import type { ReportFilter, ReportFilterErrors } from '@/lib/owner/report';

export function ReportFilterForm({
  value,
  errors,
  venues,
  onApply,
}: {
  value: ReportFilter;
  errors: ReportFilterErrors;
  venues: OwnerVenueListResponse['items'];
  onApply: (filter: ReportFilter) => void;
}) {
  const [filter, setFilter] = useState(value);
  const form = useRef<HTMLFormElement>(null);
  const hasError = Object.keys(errors).length > 0;

  useEffect(() => {
    if (hasError) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [hasError]);

  const change = (patch: Partial<ReportFilter>) => setFilter({ ...filter, ...patch });

  return (
    <form
      ref={form}
      noValidate
      aria-label="Bộ lọc báo cáo"
      onSubmit={(event) => {
        event.preventDefault();
        onApply(filter);
      }}
      className="grid grid-cols-2 items-start gap-3 sm:grid-cols-[2fr_1fr_1fr_auto]"
    >
      <div className="col-span-2 min-w-0 sm:col-span-1">
        <Field label="Cơ sở" error={errors.venueId}>
          {(control) => (
            <Select
              {...control}
              value={filter.venueId}
              onChange={(event) => change({ venueId: event.target.value })}
            >
              <option value="">Tất cả cơ sở</option>
              {venues.map((venue) => (
                <option key={venue.id} value={venue.id}>
                  {venue.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <TextField
        label="Từ ngày"
        type="date"
        value={filter.from}
        error={errors.from}
        onChange={(event) => change({ from: event.target.value })}
      />
      <TextField
        label="Đến ngày"
        type="date"
        value={filter.to}
        error={errors.to}
        onChange={(event) => change({ to: event.target.value })}
      />
      {/* Lined up with the inputs, which sit below their labels */}
      <Button type="submit" className="col-span-2 sm:col-span-1 sm:mt-7">
        Xem báo cáo
      </Button>
    </form>
  );
}
