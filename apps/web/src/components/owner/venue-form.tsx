'use client';

import {
  createVenueRequestSchema,
  MINUTES_PER_DAY,
  SLOT_MINUTES,
  type CreateVenueRequest,
  type OwnerVenue,
} from '@courtbook/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { Plus, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { DraftNotice } from '@/components/form/draft-notice';
import { Field } from '@/components/form/field';
import { FormError } from '@/components/form/form-error';
import { LeaveGuard } from '@/components/form/leave-guard';
import { SubmitButton } from '@/components/form/submit-button';
import { TextField } from '@/components/form/text-field';
import { TimeSelect } from '@/components/form/time-select';
import { useServerError } from '@/components/form/use-server-error';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useCurrentUser } from '@/lib/auth/session';
import { formatTimeRangeOfDay } from '@/lib/format';
import { useDraft } from '@/lib/forms/draft';
import { useSingleFlight } from '@/lib/forms/single-flight';
import { useCreateVenue, useUpdateVenue } from '@/lib/owner/api';
import {
  changesOf,
  emptyVenue,
  narrowsHours,
  valuesOfVenue,
  type VenueFormValues,
} from '@/lib/owner/venue-form';

const MAX_IMAGES = 10;
const TEXT_FIELDS = ['name', 'description', 'address', 'district', 'city', 'phone'] as const;

const toMinute = { setValueAs: (value: string | number) => Number(value) };
const trimmed = { setValueAs: (value: string) => value.trim() };

/** Creates a venue, or edits `venue`. */
export function VenueForm({ venue }: { venue?: OwnerVenue }) {
  const router = useRouter();
  const { data: user } = useCurrentUser();
  const create = useCreateVenue();
  const update = useUpdateVenue(venue?.id ?? '');
  const once = useSingleFlight();

  const form = useForm<VenueFormValues, unknown, CreateVenueRequest>({
    resolver: zodResolver(createVenueRequestSchema),
    defaultValues: venue ? valuesOfVenue(venue) : emptyVenue,
  });
  const { register, handleSubmit, reset, setValue, control, formState } = form;
  const { errors, isDirty } = formState;
  const values = useWatch({ control }) as VenueFormValues;
  const images = values.imageUrls ?? [];

  const draft = useDraft(`venue:${user?.id}:${venue?.id ?? 'new'}`, values, isDirty);
  useEffect(() => {
    // Keeps the saved values as the defaults, so the form knows that this is not saved
    if (draft.initial) reset(draft.initial, { keepDefaultValues: true });
  }, [draft.initial, reset]);

  const serverError = useServerError(form, [
    ...TEXT_FIELDS,
    'openMinute',
    'closeMinute',
    ...images.map((_, index) => `imageUrls.${index}` as const),
    'imageUrls',
  ]);
  const [saved, setSaved] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<CreateVenueRequest | null>(null);
  const rejected = venue?.status === 'REJECTED';
  const sending = create.isPending || update.isPending;

  async function send(body: CreateVenueRequest) {
    serverError.clear();
    setSaved(null);
    try {
      if (!venue) {
        const created = await create.mutateAsync(body);
        reset(emptyVenue);
        router.push(`/owner/venues/${created.id}/courts`);
        return;
      }
      // Compared with what this form was opened with, not with a newer answer of the API: only
      // what was typed here is sent, so a change made elsewhere meanwhile is not undone
      const opened = formState.defaultValues as VenueFormValues;
      const changes = changesOf(body, { ...venue, ...opened });
      if (!changes) return setSaved('Chưa có gì thay đổi.');
      const result = await update.mutateAsync(changes);
      reset(valuesOfVenue(result));
      setSaved(
        rejected ? 'Đã gửi duyệt lại. Cơ sở đang chờ quản trị viên duyệt.' : 'Đã lưu thay đổi.',
      );
    } catch (error) {
      serverError.show(error);
    }
  }

  const onValid = (body: CreateVenueRequest) => {
    if (venue && narrowsHours(body, venue)) return setConfirming(body);
    return send(body);
  };

  const setImages = (next: string[]) => setValue('imageUrls', next, { shouldDirty: true });

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void once(() => handleSubmit(onValid)());
      }}
      onChange={() => setSaved(null)}
      className="flex max-w-xl flex-col gap-4"
    >
      {draft.restored && (
        <DraftNotice
          onDiscard={() => {
            draft.discard();
            reset();
          }}
        />
      )}
      <TextField label="Tên cơ sở" error={errors.name?.message} {...register('name')} />
      <Field label="Mô tả (không bắt buộc)" error={errors.description?.message}>
        {(control) => <Textarea {...control} {...register('description')} />}
      </Field>
      <TextField
        label="Địa chỉ"
        autoComplete="street-address"
        hint="Số nhà và tên đường"
        error={errors.address?.message}
        {...register('address')}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Quận/huyện" error={errors.district?.message} {...register('district')} />
        <TextField label="Tỉnh/thành phố" error={errors.city?.message} {...register('city')} />
      </div>
      <TextField
        label="Số điện thoại"
        type="tel"
        hint="Khách thấy số này"
        error={errors.phone?.message}
        {...register('phone')}
      />
      <div className="grid grid-cols-2 gap-4">
        <TimeSelect
          label="Giờ mở cửa"
          from={0}
          to={MINUTES_PER_DAY - SLOT_MINUTES}
          error={errors.openMinute?.message}
          {...register('openMinute', toMinute)}
        />
        <TimeSelect
          label="Giờ đóng cửa"
          from={SLOT_MINUTES}
          to={MINUTES_PER_DAY}
          error={errors.closeMinute?.message}
          {...register('closeMinute', toMinute)}
        />
      </div>

      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="font-medium">Ảnh (không bắt buộc)</legend>
        <p className="type-caption text-muted-foreground">
          Dán đường dẫn ảnh bắt đầu bằng https://. Ảnh đầu tiên là ảnh đại diện.
        </p>
        {images.map((_, index) => (
          <div key={index} className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <TextField
                label={`Ảnh ${index + 1}`}
                type="url"
                error={errors.imageUrls?.[index]?.message}
                {...register(`imageUrls.${index}`, trimmed)}
              />
            </div>
            <Button
              variant="outline"
              size="icon"
              onClick={() => setImages(images.filter((_, other) => other !== index))}
            >
              <Trash2 aria-hidden="true" strokeWidth={1.75} />
              <span className="sr-only">Xóa ảnh {index + 1}</span>
            </Button>
          </div>
        ))}
        {errors.imageUrls?.message && (
          <p role="alert" className="type-caption text-destructive">
            {errors.imageUrls.message}
          </p>
        )}
        {images.length < MAX_IMAGES && (
          <Button
            variant="outline"
            className="self-start"
            onClick={() => setImages([...images, ''])}
          >
            <Plus aria-hidden="true" strokeWidth={1.75} />
            Thêm ảnh
          </Button>
        )}
      </fieldset>

      {serverError.formError && <FormError error={serverError.formError} />}
      {rejected && (
        <p className="font-medium">
          Lưu (kể cả khi không đổi gì) sẽ gửi cơ sở về trạng thái Chờ duyệt.
        </p>
      )}
      <SubmitButton pending={sending} pendingLabel="Đang lưu…">
        {!venue ? 'Tạo cơ sở' : rejected ? 'Lưu và gửi duyệt lại' : 'Lưu thay đổi'}
      </SubmitButton>
      {/* Always there, so that the text is read out when it appears */}
      <p role="status" className="font-medium empty:sr-only">
        {saved}
      </p>

      <LeaveGuard when={isDirty} onLeave={draft.discard} />
      <ConfirmDialog
        open={confirming !== null}
        title="Thu hẹp giờ mở cửa?"
        confirmLabel="Lưu giờ mới"
        onCancel={() => setConfirming(null)}
        onConfirm={() => {
          const body = confirming!;
          setConfirming(null);
          void once(() => send(body));
        }}
      >
        {confirming && venue && (
          <>
            <p>
              Giờ mở cửa đổi từ {formatTimeRangeOfDay(venue.openMinute, venue.closeMinute)} thành{' '}
              <strong>{formatTimeRangeOfDay(confirming.openMinute, confirming.closeMinute)}</strong>
              .
            </p>
            <p>Đơn đã đặt trong giờ bị cắt vẫn được giữ, bạn vẫn cần phục vụ khách.</p>
          </>
        )}
      </ConfirmDialog>
    </form>
  );
}
