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
import { useEffect, useId, useState } from 'react';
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
import {
  dayTitle,
  formatDuration,
  formatMinute,
  formatMoney,
  formatTimeRangeOfDay,
} from '@/lib/format';
import { useDraft } from '@/lib/forms/draft';
import { useSingleFlight } from '@/lib/forms/single-flight';
import { useCreateBlock, useCreateWalkIn, useWalkInQuote } from '@/lib/owner/api';
import {
  firstMinuteAfter,
  walkInAllowed,
  type NewAt,
  type PickedRange,
} from '@/lib/owner/calendar';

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

type Hours = Pick<CalendarResponse, 'openMinute' | 'closeMinute'>;

/**
 * One hour for a booking, the tapped half hour for a block, both inside the opening hours. A game
 * that has started gets an end that is still ahead, and a block starts ahead. `ahead` is the first
 * half hour mark that is (see firstMinuteAfter).
 */
function timesAt(at: NewAt, kind: EntryKind, { openMinute, closeMinute }: Hours, ahead: number) {
  if (kind === 'walk-in') {
    const latest = closeMinute - MIN_BOOKING_MINUTES;
    const startMinute = Math.max(openMinute, Math.min(at.minute, latest));
    const endMinute = Math.min(closeMinute, Math.max(startMinute + MIN_BOOKING_MINUTES, ahead));
    return { startMinute, endMinute };
  }
  const wanted = Math.max(at.minute, ahead);
  const startMinute = Math.max(openMinute, Math.min(wanted, closeMinute - SLOT_MINUTES));
  return { startMinute, endMinute: startMinute + SLOT_MINUTES };
}

export function NewEntryForm({
  calendar,
  at,
  today,
  now,
  onCourtChange,
  onRangeChange,
  onDone,
  onCancel,
}: {
  calendar: CalendarResponse;
  /** The free half hour that was tapped */
  at: NewAt;
  today: string;
  now: number;
  onCourtChange: (courtId: string) => void;
  /** The court and times now chosen, null once the form is gone. Must stay the same function */
  onRangeChange: (range: PickedRange | null) => void;
  onDone: (booking: OwnerBooking, kind: EntryKind) => void;
  onCancel: () => void;
}) {
  const { data: user } = useCurrentUser();
  const [chosenKind, setKind] = useState<EntryKind>('walk-in');
  const walkIn = useCreateWalkIn();
  const block = useCreateBlock();
  const once = useSingleFlight();
  const reasonId = useId();
  const { openMinute, closeMinute, venueId } = calendar;
  const courts = calendar.courts.filter((court) => court.isActive);
  const ahead = firstMinuteAfter(at.date, now);
  const possible: Record<EntryKind, boolean> = {
    'walk-in': walkInAllowed(at.date, today),
    block: Math.max(openMinute, ahead) <= closeMinute - SLOT_MINUTES,
  };
  const other: EntryKind = chosenKind === 'walk-in' ? 'block' : 'walk-in';
  const kind = possible[chosenKind] ? chosenKind : other;

  const form = useForm<Values>({
    resolver: ((values, context, options) =>
      RESOLVERS[kind](values as never, context, options as never)) as Resolver<Values>,
    defaultValues: { date: at.date, ...timesAt(at, kind, calendar, ahead), ...EMPTY_TEXT },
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
    // The clock is read here and not followed: a passing half hour must not undo what was chosen
    const times = timesAt(
      { courtId, date: atDate, minute: atMinute },
      kind,
      { openMinute, closeMinute },
      firstMinuteAfter(atDate, Date.now()),
    );
    setValue('date', atDate);
    setValue('startMinute', times.startMinute);
    setValue('endMinute', times.endMinute);
  }, [atDate, atMinute, courtId, kind, openMinute, closeMinute, setValue]);
  // An error about the time or court before does not apply to the new one
  const place = `${courtId}:${atDate}:${atMinute}:${kind}`;
  const [errorPlace, setErrorPlace] = useState(place);
  if (errorPlace !== place) {
    setErrorPlace(place);
    clearError();
  }

  useEffect(() => {
    onRangeChange({ courtId: at.courtId, date, startMinute, endMinute });
  }, [at.courtId, date, startMinute, endMinute, onRangeChange]);
  useEffect(() => () => onRangeChange(null), [onRangeChange]);

  const length = endMinute - startMinute;
  const priced =
    kind === 'walk-in' && length >= MIN_BOOKING_MINUTES && length <= MAX_BOOKING_MINUTES;
  const quote = useWalkInQuote(courtId, priced ? { date, startMinute, endMinute } : null);
  const minLength = kind === 'walk-in' ? MIN_BOOKING_MINUTES : SLOT_MINUTES;
  /** The first and last end that a start allows */
  const endsFrom = (start: number) =>
    kind === 'walk-in'
      ? {
          first: Math.max(start + minLength, ahead),
          last: Math.min(closeMinute, start + MAX_BOOKING_MINUTES),
        }
      : { first: start + minLength, last: closeMinute };
  const ends = endsFrom(startMinute);
  // A walk-in may have started up to 4 hours before the first end that is still ahead
  const earliest = kind === 'walk-in' ? ahead - MAX_BOOKING_MINUTES : ahead;
  const firstStart = Math.max(openMinute, earliest);

  function changeStart(start: number) {
    // Keeps the length where it still fits
    const { first, last } = endsFrom(start);
    const wanted = start + Math.max(minLength, endMinute - startMinute);
    setValue('endMinute', Math.min(last, Math.max(first, wanted)));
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
              'flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border-2 border-court-cover bg-card px-2 text-center font-medium has-focus-visible:outline-2 has-focus-visible:outline-ring has-disabled:cursor-default has-disabled:text-muted-foreground',
              kind === item.kind && 'border-ink bg-ball',
            )}
          >
            <input
              type="radio"
              name="entry-kind"
              checked={kind === item.kind}
              disabled={!possible[item.kind]}
              aria-describedby={possible[item.kind] ? undefined : reasonId}
              onChange={() => setKind(item.kind)}
              className="size-4 shrink-0"
            />
            {item.label}
          </label>
        ))}
      </fieldset>
      {!(possible['walk-in'] && possible.block) && (
        <p id={reasonId}>
          {possible.block
            ? 'Đơn tại quầy chỉ tạo được cho 14 ngày tới, như khách đặt online. Ngày này chỉ khóa giờ được.'
            : 'Khóa giờ phải bắt đầu sau giờ hiện tại, hôm nay không còn giờ nào như vậy.'}
        </p>
      )}
      {draft.restored && (
        <DraftNotice
          discardLabel="Xóa, nhập mới"
          onDiscard={() => {
            draft.discard();
            reset({ date: at.date, startMinute, endMinute, ...EMPTY_TEXT });
          }}
        />
      )}

      <Field label="Sân" hint={dayTitle(at.date, today)}>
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
          // The chosen value stays in the list when the clock has passed it: the API refuses it
          from={Math.min(startMinute, firstStart)}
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
          from={Math.min(endMinute, ends.first)}
          to={ends.last}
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
              {startMinute < ahead && (
                <p className="type-caption font-medium">
                  Giờ chơi đã bắt đầu: vẫn tính đủ cả khung{' '}
                  {formatTimeRangeOfDay(startMinute, endMinute)}.
                </p>
              )}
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
        <p className="type-caption">
          Giờ đã khóa thì khách không đặt được. Mở lại được sau.
          {at.minute < ahead && ` Khóa giờ chỉ bắt đầu được từ ${formatMinute(firstStart)}.`}
        </p>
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
