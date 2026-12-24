'use client';

// The price list of one court. Gaps and overlaps show while typing; saving replaces all rules.
import {
  dayTypeSchema,
  MINUTES_PER_DAY,
  SLOT_MINUTES,
  type DayType,
  type OwnerCourt,
  type OwnerVenue,
} from '@courtbook/shared';
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { DraftNotice } from '@/components/form/draft-notice';
import { FormError } from '@/components/form/form-error';
import { LeaveGuard } from '@/components/form/leave-guard';
import { SubmitButton } from '@/components/form/submit-button';
import { TextField } from '@/components/form/text-field';
import { TimeSelect } from '@/components/form/time-select';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api';
import { useCurrentUser } from '@/lib/auth/session';
import { formatMoney } from '@/lib/format';
import { readDraft, useDraft } from '@/lib/forms/draft';
import { useSingleFlight } from '@/lib/forms/single-flight';
import { useReplacePriceRules } from '@/lib/owner/api';
import {
  checkPrices,
  nextRow,
  overlapping,
  parsePrice,
  priceErrorsOf,
  rowsOfRules,
  samePrices,
  stretchesOf,
  type PriceErrors,
  type PriceRow,
} from '@/lib/owner/price-editor';
import { PriceTimeline } from './price-timeline';

const DAY_LABELS: Record<DayType, string> = {
  WEEKDAY: 'Ngày thường (thứ Hai đến thứ Sáu)',
  WEEKEND: 'Cuối tuần (thứ Bảy, Chủ nhật)',
};

let added = 0;
const newKey = () => `new-${Date.now()}-${added++}`;

export function PriceEditor({ venue, court }: { venue: OwnerVenue; court: OwnerCourt }) {
  const { data: user } = useCurrentUser();
  const replace = useReplacePriceRules(venue.id);
  const once = useSingleFlight();
  const draftKey = `prices:${user?.id}:${court.id}`;
  const saved = rowsOfRules(court.priceRules);
  const [rows, setRows] = useState(() => readDraft<PriceRow[]>(draftKey) ?? saved);
  // Newer prices from the server replace a list that nobody has touched
  const [base, setBase] = useState(saved);
  if (!samePrices(base, saved)) {
    setBase(saved);
    if (samePrices(rows, base)) setRows(saved);
  }
  const dirty = !samePrices(rows, saved);
  const draft = useDraft(draftKey, rows, dirty);

  // Errors show from the first try to save, and then follow what is typed
  const [tried, setTried] = useState(0);
  const [refused, setRefused] = useState<PriceErrors | null>(null);
  const [failure, setFailure] = useState<ApiError | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const errors = refused ?? (tried > 0 ? (checkPrices(rows).errors ?? null) : null);

  useEffect(() => {
    if (tried > 0) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [tried]);

  function change(next: PriceRow[]) {
    setRows(next);
    setRefused(null);
    setMessage(null);
  }

  async function save() {
    setFailure(null);
    setMessage(null);
    const checked = checkPrices(rows);
    if (checked.errors) return setTried((count) => count + 1);
    try {
      const result = await replace.mutateAsync({ courtId: court.id, ...checked.body });
      setRows(rowsOfRules(result.priceRules));
      setTried(0);
      setMessage('Đã lưu bảng giá.');
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      const issues = Array.isArray(error.details.fields) ? error.details.fields : [];
      if (issues.length > 0) {
        setRefused(priceErrorsOf(issues as { path: string; message: string }[]));
        setTried((count) => count + 1);
      } else setFailure(error);
    }
  }

  const copyWeekdays = () => {
    change([
      ...rows.filter((row) => row.dayType === 'WEEKDAY'),
      ...rows
        .filter((row) => row.dayType === 'WEEKDAY')
        .map((row) => ({ ...row, dayType: 'WEEKEND' as const, key: newKey() })),
    ]);
    setCopying(false);
  };

  return (
    <form
      ref={form}
      noValidate
      aria-label={`Bảng giá ${court.name}`}
      onSubmit={(event) => {
        event.preventDefault();
        void once(save);
      }}
      className="flex flex-col gap-6"
    >
      {draft.restored && (
        <DraftNotice
          onDiscard={() => {
            draft.discard();
            change(saved);
          }}
        />
      )}
      {dayTypeSchema.options.map((dayType) => {
        const ofDay = rows.filter((row) => row.dayType === dayType);
        const clashes = overlapping(ofDay);
        return (
          <fieldset key={dayType} className="flex min-w-0 flex-col gap-3">
            <legend className="type-section-title mb-2">{DAY_LABELS[dayType]}</legend>
            <PriceTimeline stretches={stretchesOf(ofDay, venue)} />
            {ofDay.map((row, position) => {
              const index = rows.indexOf(row);
              const update = (patch: Partial<PriceRow>) =>
                change(rows.map((item) => (item === row ? { ...item, ...patch } : item)));
              const price = parsePrice(row.price);
              const outside =
                row.startMinute < venue.openMinute || row.endMinute > venue.closeMinute;
              return (
                <div
                  key={row.key}
                  role="group"
                  aria-label={`Khung giá ${position + 1}`}
                  className="flex flex-col gap-2 rounded-lg border border-court-cover bg-card p-3"
                >
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_1fr_1.5fr]">
                    <TimeSelect
                      label="Từ"
                      // Rows from before the hours were narrowed still have to show their time
                      from={Math.min(venue.openMinute, row.startMinute)}
                      to={Math.max(venue.closeMinute, row.startMinute) - SLOT_MINUTES}
                      value={row.startMinute}
                      error={errors?.rows[index]?.startMinute}
                      onChange={(event) => update({ startMinute: Number(event.target.value) })}
                    />
                    <TimeSelect
                      label="Đến"
                      from={Math.min(venue.openMinute + SLOT_MINUTES, row.endMinute)}
                      to={Math.min(Math.max(venue.closeMinute, row.endMinute), MINUTES_PER_DAY)}
                      value={row.endMinute}
                      error={errors?.rows[index]?.endMinute}
                      onChange={(event) => update({ endMinute: Number(event.target.value) })}
                    />
                    <div className="col-span-2 sm:col-span-1">
                      <TextField
                        label="Giá mỗi giờ (đ)"
                        inputMode="numeric"
                        autoComplete="off"
                        value={row.price}
                        hint={typeof price === 'number' ? formatMoney(price) : 'Ví dụ 80.000'}
                        error={errors?.rows[index]?.pricePerHour}
                        onChange={(event) => update({ price: event.target.value })}
                      />
                    </div>
                  </div>
                  {clashes.has(position) && (
                    <p className="type-caption font-medium text-destructive">
                      Chồng giờ với một khung giá khác.
                    </p>
                  )}
                  {outside && (
                    <p className="type-caption text-muted-foreground">
                      Phần nằm ngoài giờ mở cửa không dùng tới.
                    </p>
                  )}
                  <Button
                    variant="ghost"
                    className="self-start"
                    onClick={() => change(rows.filter((item) => item !== row))}
                  >
                    <Trash2 aria-hidden="true" strokeWidth={1.75} />
                    Xóa khung
                    <span className="sr-only"> {position + 1}</span>
                  </Button>
                </div>
              );
            })}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                onClick={() => change([...rows, nextRow(ofDay, venue, dayType, newKey())])}
              >
                <Plus aria-hidden="true" strokeWidth={1.75} />
                Thêm khung giá
              </Button>
              {dayType === 'WEEKEND' && rows.some((row) => row.dayType === 'WEEKDAY') && (
                <Button
                  variant="outline"
                  onClick={() => (ofDay.length > 0 ? setCopying(true) : copyWeekdays())}
                >
                  Chép giá ngày thường
                </Button>
              )}
            </div>
          </fieldset>
        );
      })}

      {errors?.list && (
        <p role="alert" className="font-medium text-destructive">
          {errors.list}
        </p>
      )}
      {failure && <FormError error={failure} />}
      <p className="type-caption text-muted-foreground">
        Đơn đã đặt giữ giá cũ. Giá mới chỉ áp dụng cho đơn đặt sau khi lưu.
      </p>
      <SubmitButton pending={replace.isPending} pendingLabel="Đang lưu…">
        Lưu bảng giá
      </SubmitButton>
      <p role="status" className="font-medium empty:sr-only">
        {message}
      </p>

      <LeaveGuard when={dirty} onLeave={draft.discard} />
      <ConfirmDialog
        open={copying}
        title="Thay giá cuối tuần?"
        confirmLabel="Chép giá ngày thường"
        onCancel={() => setCopying(false)}
        onConfirm={copyWeekdays}
      >
        <p>Các khung giá cuối tuần đang có được thay bằng bản chép của ngày thường.</p>
      </ConfirmDialog>
    </form>
  );
}
