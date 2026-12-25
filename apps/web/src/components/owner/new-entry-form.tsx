'use client';

// Taking a free hour from the calendar: a booking at the counter, or blocking the hours.
import {
  createBlockRequestSchema,
  createWalkInRequestSchema,
  MAX_BOOKING_MINUTES,
  MIN_BOOKING_MINUTES,
  SLOT_MINUTES,
  type CalendarResponse,
  type CreateWalkInRequest,
  type OwnerBooking,
} from '@courtbook/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { cn } from 'cn';
import { useEffect, useState } from 'react';
import { useForm, useWatch, type Resolver } from 'react-hook-form';
import { DraftNotice } from '@/components/form/draft-notice';
import { Field } from '@/components/form/field';
import { FormError } from '@/components/form/form-error';
import { LeaveGuard } from '@/components/form/leave-guard';
import { SubmitButton } from '@/components/form/submit-button';
import { TextField } from '@/components/form/text-field';
import { TimeSelect } from '@/components/form/time-select';
import { useServerError } from '@/components/form/use-server-error';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useCurrentUser } from '@/lib/auth/session';
import { useQuote } from '@/lib/booking/api';
import { formatDateFromToday, formatDuration, formatMoney } from '@/lib/format';
import { useDraft } from '@/lib/forms/draft';
import { useSingleFlight } from '@/lib/forms/single-flight';
import { useCreateBlock, useCreateWalkIn } from '@/lib/owner/api';
import type { NewAt } from '@/lib/owner/calendar';

export type EntryKind = 'walk-in' | 'block';

const KINDS: { kind: EntryKind; label: string }[] = [
  { kind: 'walk-in', label: 'Đơn tại quầy' },
  { kind: 'block', label: 'Khóa giờ' },
];

type Values = CreateWalkInRequest;
/** Kept in the tab while it is being typed. The time comes from the tapped cell instead. */
type Text = { customerName: string; customerPhone: string; note: string };

const EMPTY_TEXT: Text = { customerName: '', customerPhone: '', note: '' };
const RESOLVERS = {
  'walk-in': zodResolver(createWalkInRequestSchema),
  block: zodResolver(createBlockRequestSchema),
};

/** One hour for a booking, the tapped half hour for a block, both inside the opening hours. */
function timesAt(at: NewAt, kind: EntryKind, closeMinute: number) {
  const length = kind === 'walk-in' ? MIN_BOOKING_MINUTES : SLOT_MINUTES;
  const latest = closeMinute - (kind === 'walk-in' ? MIN_BOOKING_MINUTES : SLOT_MINUTES);
  const startMinute = Math.min(at.minute, latest);
  return { startMinute, endMinute: startMinute + length };
}

export function NewEntryForm({
  calendar,
  at,
  today,
  onCourtChange,
  onDone,
  onCancel,
}: {
  calendar: CalendarResponse;
  /** The free half hour that was tapped */
  at: NewAt;
  today: string;
  onCourtChange: (courtId: string) => void;
  onDone: (booking: OwnerBooking, kind: EntryKind) => void;
  onCancel: () => void;
}) {
  const { data: user } = useCurrentUser();
  const [kind, setKind] = useState<EntryKind>('walk-in');
  const walkIn = useCreateWalkIn();
  const block = useCreateBlock();
  const once = useSingleFlight();
  const { openMinute, closeMinute, venueId } = calendar;
  const courts = calendar.courts.filter((court) => court.isActive);

  const form = useForm<Values>({
    resolver: ((values, context, options) =>
      RESOLVERS[kind](values as never, context, options as never)) as Resolver<Values>,
    defaultValues: { date: at.date, ...timesAt(at, 'walk-in', closeMinute), ...EMPTY_TEXT },
  });
  const { register, handleSubmit, reset, setValue, control, formState } = form;
  const { errors } = formState;
  const [date, startMinute, endMinute, customerName, customerPhone, note] = useWatch({
    control,
    name: ['date', 'startMinute', 'endMinute', 'customerName', 'customerPhone', 'note'],
  });
  const text: Text = {
    customerName: customerName ?? '',
    customerPhone: (customerPhone as string | undefined) ?? '',
    note: note ?? '',
  };
  const dirty = Object.values(text).some(Boolean);
  const draft = useDraft<Text>(`entry:${user?.id}:${venueId}`, text, dirty);
  const serverError = useServerError(form, [
    'customerName',
    'customerPhone',
    'note',
    'startMinute',
    'endMinute',
  ]);

  useEffect(() => {
    if (!draft.initial) return;
    for (const [name, value] of Object.entries(draft.initial)) {
      setValue(name as keyof Text, value as string);
    }
  }, [draft.initial, setValue]);

  // Another cell or the other kind: the time follows, what was typed stays
  const { date: atDate, minute: atMinute, courtId } = at;
  const clearError = serverError.clear;
  useEffect(() => {
    const times = timesAt({ courtId, date: atDate, minute: atMinute }, kind, closeMinute);
    setValue('date', atDate);
    setValue('startMinute', times.startMinute);
    setValue('endMinute', times.endMinute);
  }, [atDate, atMinute, courtId, kind, closeMinute, setValue]);
  // An error about the time or court before does not apply to the new one
  const place = `${courtId}:${atDate}:${atMinute}:${kind}`;
  const [errorPlace, setErrorPlace] = useState(place);
  if (errorPlace !== place) {
    setErrorPlace(place);
    clearError();
  }

  const length = endMinute - startMinute;
  const priced =
    kind === 'walk-in' && length >= MIN_BOOKING_MINUTES && length <= MAX_BOOKING_MINUTES;
  const quote = useQuote(priced ? { courtId, date, startMinute, endMinute } : null, null);
  const minLength = kind === 'walk-in' ? MIN_BOOKING_MINUTES : SLOT_MINUTES;
  const maxEnd =
    kind === 'walk-in' ? Math.min(closeMinute, startMinute + MAX_BOOKING_MINUTES) : closeMinute;

  function changeStart(start: number) {
    // Keeps the length where it still fits
    const end = Math.min(closeMinute, start + Math.max(minLength, endMinute - startMinute));
    setValue('endMinute', end);
  }

  async function send(body: Values) {
    serverError.clear();
    const { date, startMinute, endMinute, note } = body;
    try {
      const booking =
        kind === 'walk-in'
          ? await walkIn.mutateAsync({ courtId, body })
          : await block.mutateAsync({
              courtId,
              body: { date, startMinute, endMinute, note },
            });
      draft.discard();
      onDone(booking, kind);
    } catch (error) {
      serverError.show(error);
    }
  }

  const pending = walkIn.isPending || block.isPending;

  return (
    <form
      noValidate
      aria-label={kind === 'walk-in' ? 'Tạo đơn tại quầy' : 'Khóa giờ'}
      onSubmit={(event) => {
        event.preventDefault();
        void once(() => handleSubmit(send)());
      }}
      className="flex flex-col gap-3"
    >
      <fieldset className="grid grid-cols-2 gap-2">
        <legend className="sr-only">Loại</legend>
        {KINDS.map((item) => (
          <label
            key={item.kind}
            className={cn(
              'flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border-2 border-court-cover bg-card px-2 text-center font-medium has-focus-visible:outline-2 has-focus-visible:outline-ring',
              kind === item.kind && 'border-ink bg-ball',
            )}
          >
            <input
              type="radio"
              name="entry-kind"
              checked={kind === item.kind}
              onChange={() => setKind(item.kind)}
              className="size-4 shrink-0"
            />
            {item.label}
          </label>
        ))}
      </fieldset>
      {draft.restored && (
        <DraftNotice
          discardLabel="Xóa, nhập mới"
          onDiscard={() => {
            draft.discard();
            reset({ date: at.date, startMinute, endMinute, ...EMPTY_TEXT });
          }}
        />
      )}

      <Field label="Sân" hint={`Ngày ${formatDateFromToday(at.date, today)}`}>
        {(field) => (
          <Select
            {...field}
            value={courtId}
            onChange={(event) => onCourtChange(event.target.value)}
          >
            {courts.map((court) => (
              <option key={court.id} value={court.id}>
                {court.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <TimeSelect
          label="Từ"
          from={openMinute}
          to={closeMinute - minLength}
          error={errors.startMinute?.message}
          {...register('startMinute', {
            valueAsNumber: true,
            onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
              changeStart(Number(event.target.value)),
          })}
        />
        <TimeSelect
          label="Đến"
          from={startMinute + minLength}
          to={maxEnd}
          error={errors.endMinute?.message}
          {...register('endMinute', { valueAsNumber: true })}
        />
      </div>

      {kind === 'walk-in' && (
        <>
          <TextField
            label="Tên khách"
            autoComplete="off"
            error={errors.customerName?.message}
            {...register('customerName')}
          />
          <TextField
            label="Số điện thoại (không bắt buộc)"
            type="tel"
            autoComplete="off"
            error={errors.customerPhone?.message}
            {...register('customerPhone')}
          />
        </>
      )}
      <Field label="Ghi chú (không bắt buộc)" error={errors.note?.message}>
        {(field) => <Textarea {...field} rows={2} {...register('note')} />}
      </Field>

      {kind === 'walk-in' ? (
        <div role="status" className="rounded-lg border-2 border-ink bg-card p-3">
          {!priced ? (
            <p>Một đơn dài từ 1 đến 4 giờ.</p>
          ) : quote.data ? (
            <>
              <p className="font-semibold">
                Thu tại sân {formatMoney(quote.data.totalAmount)} ({formatDuration(length)})
              </p>
              <p className="type-caption">Khách trả đủ tại sân, không có cọc.</p>
            </>
          ) : quote.error ? (
            <>
              <p className="text-destructive">{quote.error.message}</p>
              <Button variant="outline" onClick={() => void quote.refetch()}>
                Tính lại giá
              </Button>
            </>
          ) : (
            <p>Đang tính giá…</p>
          )}
        </div>
      ) : (
        <p className="type-caption">Giờ đã khóa thì khách không đặt được. Mở lại được sau.</p>
      )}

      {serverError.formError && <FormError error={serverError.formError} />}
      <div className="flex flex-col gap-2">
        <SubmitButton
          pending={pending}
          pendingLabel="Đang lưu…"
          disabled={kind === 'walk-in' && !quote.data}
        >
          {kind === 'walk-in' ? 'Tạo đơn tại quầy' : 'Khóa giờ'}
        </SubmitButton>
        <Button
          variant="outline"
          disabled={pending}
          onClick={() => {
            draft.discard();
            onCancel();
          }}
        >
          Thôi
        </Button>
      </div>
      <LeaveGuard when={dirty} onLeave={draft.discard} />
    </form>
  );
}
