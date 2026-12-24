'use client';

import {
  createCourtRequestSchema,
  sportSchema,
  type CreateCourtRequest,
  type OwnerCourt,
} from '@courtbook/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { DraftNotice } from '@/components/form/draft-notice';
import { Field } from '@/components/form/field';
import { FormError } from '@/components/form/form-error';
import { LeaveGuard } from '@/components/form/leave-guard';
import { SubmitButton } from '@/components/form/submit-button';
import { TextField } from '@/components/form/text-field';
import { useServerError } from '@/components/form/use-server-error';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { useCurrentUser } from '@/lib/auth/session';
import { useDraft } from '@/lib/forms/draft';
import { useSingleFlight } from '@/lib/forms/single-flight';
import { useCreateCourt, useUpdateCourt } from '@/lib/owner/api';
import { SPORT_LABELS } from '@/lib/venues/sports';

const EMPTY: CreateCourtRequest = { name: '', sport: 'BADMINTON' };

/** Adds a court to the venue, or renames `court` and changes its sport. */
export function CourtForm({
  venueId,
  court,
  onDone,
}: {
  venueId: string;
  court?: OwnerCourt;
  /** Saved or given up, for the form of an existing court */
  onDone?: () => void;
}) {
  const { data: user } = useCurrentUser();
  const create = useCreateCourt(venueId);
  const update = useUpdateCourt(venueId);
  const once = useSingleFlight();
  const saved = court ? { name: court.name, sport: court.sport } : EMPTY;
  const form = useForm<CreateCourtRequest>({
    resolver: zodResolver(createCourtRequestSchema),
    defaultValues: saved,
  });
  const { register, handleSubmit, reset, setFocus, control, formState } = form;
  const { errors, isDirty } = formState;
  const values = useWatch({ control });
  const draft = useDraft<CreateCourtRequest>(
    `court:${user?.id}:${court?.id ?? venueId}`,
    values as CreateCourtRequest,
    isDirty,
  );
  const serverError = useServerError(form, ['name', 'sport']);
  const [added, setAdded] = useState<string | null>(null);

  useEffect(() => {
    if (draft.initial) reset(draft.initial, { keepDefaultValues: true });
  }, [draft.initial, reset]);
  // "Sửa" opens this form in place of its button: the focus goes into it
  const courtId = court?.id;
  useEffect(() => {
    if (courtId) setFocus('name');
  }, [courtId, setFocus]);

  async function send(body: CreateCourtRequest) {
    serverError.clear();
    setAdded(null);
    try {
      if (court) {
        await update.mutateAsync({ id: court.id, ...body });
        reset(body);
        onDone?.();
      } else {
        const created = await create.mutateAsync(body);
        reset(EMPTY);
        setAdded(`Đã thêm ${created.name}. Nhập giá ở tab Bảng giá thì khách mới đặt được.`);
        setFocus('name');
      }
    } catch (error) {
      serverError.show(error);
    }
  }

  return (
    <form
      noValidate
      aria-label={court ? `Sửa ${court.name}` : 'Thêm sân'}
      onSubmit={(event) => {
        event.preventDefault();
        void once(() => handleSubmit(send)());
      }}
      onChange={() => setAdded(null)}
      className="flex flex-col gap-3"
    >
      {draft.restored && (
        <DraftNotice
          onDiscard={() => {
            draft.discard();
            reset();
          }}
        />
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          label="Tên sân"
          placeholder="Sân 1"
          error={errors.name?.message}
          {...register('name')}
        />
        <Field label="Môn" error={errors.sport?.message}>
          {(field) => (
            <Select {...field} {...register('sport')}>
              {sportSchema.options.map((sport) => (
                <option key={sport} value={sport}>
                  {SPORT_LABELS[sport]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      {serverError.formError && <FormError error={serverError.formError} />}
      <div className="flex flex-wrap gap-2 *:w-auto">
        <SubmitButton pending={create.isPending || update.isPending} pendingLabel="Đang lưu…">
          {court ? 'Lưu sân' : 'Thêm sân'}
        </SubmitButton>
        {court && (
          <Button
            variant="outline"
            onClick={() => {
              draft.discard();
              onDone?.();
            }}
          >
            Thôi sửa
          </Button>
        )}
      </div>
      <p role="status" className="font-medium empty:sr-only">
        {added}
      </p>
      <LeaveGuard when={isDirty} onLeave={draft.discard} />
    </form>
  );
}
