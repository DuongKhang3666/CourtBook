'use client';

import type { AdminVenue } from '@courtbook/shared';
import { rejectVenueRequestSchema } from '@courtbook/shared';
import { useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Field } from '@/components/form/field';
import { FormError } from '@/components/form/form-error';
import { LeaveGuard } from '@/components/form/leave-guard';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { VenueImage } from '@/components/venue/venue-image';
import { VenueStatusBadge } from '@/components/venue-status-badge';
import { useDecideVenue } from '@/lib/admin/api';
import { ApiError } from '@/lib/api';
import { useCurrentUser } from '@/lib/auth/session';
import { formatTimeRangeOfDay } from '@/lib/format';
import { clearDraft, readDraft, useDraft } from '@/lib/forms/draft';
import { useSingleFlight } from '@/lib/forms/single-flight';
import { ReviewCourts, unpricedCourts } from './review-courts';

export function VenueReview({
  venue,
  onDecided,
}: {
  venue: AdminVenue;
  /** `failed` when the venue could not be decided on any more */
  onDecided: (message: string, failed?: boolean) => void;
}) {
  const { data: user } = useCurrentUser();
  const decide = useDecideVenue(venue.id);
  const once = useSingleFlight();
  const draftKey = `reject:${user?.id}:${venue.id}`;
  const [reason, setReason] = useState(() => readDraft<string>(draftKey) ?? '');
  const draft = useDraft(draftKey, reason, reason !== '');
  const [dialog, setDialog] = useState<'approve' | 'reject' | null>(null);
  const [reasonError, setReasonError] = useState<string>();
  const [failure, setFailure] = useState<ApiError | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // Opened from the list: the reader starts at the name, not at the top of the page
  useEffect(() => heading.current?.focus(), []);

  function open(next: 'approve' | 'reject' | null) {
    setDialog(next);
    setFailure(null);
    setReasonError(undefined);
  }

  async function send(decision: { approve: true } | { approve: false; reason: string }) {
    setFailure(null);
    try {
      await decide.mutateAsync(decision);
      clearDraft(draftKey);
      setReason('');
      onDecided(
        decision.approve
          ? `Đã duyệt "${venue.name}". Khách đã nhìn thấy cơ sở này.`
          : `Đã từ chối "${venue.name}".`,
      );
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      // Somebody else decided first, or the venue is gone
      if (error.status === 409 || error.status === 404) return onDecided(error.message, true);
      const fields = Array.isArray(error.details.fields) ? error.details.fields : [];
      const field = (fields as { path: string; message: string }[]).find(
        (item) => item.path === 'reason',
      );
      if (field) setReasonError(field.message);
      else setFailure(error);
    }
  }

  function reject() {
    const checked = rejectVenueRequestSchema.safeParse({ reason });
    if (!checked.success) {
      setReasonError(checked.error.issues[0]!.message);
      reasonRef.current?.focus();
      return;
    }
    void once(() => send({ approve: false, reason: checked.data.reason }));
  }

  const rows = [
    ['Địa chỉ', `${venue.address}, ${venue.district}, ${venue.city}`],
    ['Điện thoại cơ sở', venue.phone],
    ['Giờ mở cửa', formatTimeRangeOfDay(venue.openMinute, venue.closeMinute)],
    ['Chủ sân', venue.owner.fullName],
    ['Email', venue.owner.email],
    ['Điện thoại chủ sân', venue.owner.phone],
  ];

  return (
    <article className="flex max-w-xl flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 ref={heading} tabIndex={-1} className="type-page-title min-w-0 wrap-anywhere">
          {venue.name}
        </h1>
        <VenueStatusBadge status={venue.status} />
      </div>
      {venue.status === 'REJECTED' && venue.rejectionReason && (
        <p className="wrap-anywhere whitespace-pre-line text-destructive">
          Lý do đã từ chối: {venue.rejectionReason}
        </p>
      )}
      <dl className="flex flex-col gap-2 rounded-lg border border-court-cover bg-card p-4">
        {rows.map(([term, value]) => (
          <div key={term} className="flex flex-wrap justify-between gap-x-4">
            <dt className="text-muted-foreground">{term}</dt>
            <dd className="min-w-0 wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
      <section aria-labelledby="review-description" className="flex flex-col gap-2">
        <h2 id="review-description" className="type-section-title">
          Mô tả
        </h2>
        <p className="wrap-anywhere whitespace-pre-line">
          {venue.description || 'Chủ sân chưa viết mô tả.'}
        </p>
      </section>
      <ReviewCourts venue={venue} />
      <section aria-labelledby="review-photos" className="flex flex-col gap-2">
        <h2 id="review-photos" className="type-section-title">
          Ảnh
        </h2>
        {venue.imageUrls.length === 0 ? (
          <p>Chủ sân chưa thêm ảnh.</p>
        ) : (
          <ul className="grid grid-cols-2 gap-2">
            {venue.imageUrls.map((url, index) => (
              <li key={`${index}-${url}`}>
                <VenueImage
                  src={url}
                  alt={`Ảnh ${index + 1} của ${venue.name}`}
                  sizes="(min-width: 640px) 18rem, 50vw"
                  className="rounded-lg"
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      {venue.status === 'PENDING_APPROVAL' && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => open('approve')}>Duyệt cơ sở</Button>
          <Button variant="outline" onClick={() => open('reject')}>
            Từ chối
          </Button>
        </div>
      )}

      <LeaveGuard when={reason !== ''} onLeave={draft.discard} />
      <ConfirmDialog
        open={dialog === 'approve'}
        title={`Duyệt "${venue.name}"?`}
        confirmLabel="Duyệt cơ sở"
        pending={decide.isPending}
        onCancel={() => open(null)}
        onConfirm={() => void once(() => send({ approve: true }))}
      >
        <p>Khách sẽ nhìn thấy cơ sở này và đặt sân được.</p>
        <p>Hiện chưa có chức năng gỡ một cơ sở đã duyệt.</p>
        {unpricedCourts(venue).length > 0 && (
          <p className="font-medium text-warning">
            Chưa có giá:{' '}
            {unpricedCourts(venue)
              .map((court) => court.name)
              .join(', ')}
            . Khách chưa đặt được các sân này.
          </p>
        )}
        {failure && <FormError error={failure} />}
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'reject'}
        title={`Từ chối "${venue.name}"?`}
        confirmLabel="Từ chối cơ sở"
        destructive
        pending={decide.isPending}
        initialFocus={reasonRef}
        onCancel={() => open(null)}
        onConfirm={reject}
        fields={
          <>
            <Field label="Lý do từ chối" error={reasonError}>
              {(control) => (
                <Textarea
                  {...control}
                  ref={reasonRef}
                  maxLength={500}
                  value={reason}
                  onChange={(event) => {
                    setReason(event.target.value);
                    setReasonError(undefined);
                  }}
                />
              )}
            </Field>
            {failure && <FormError error={failure} />}
          </>
        }
      >
        <p>Chủ sân đọc được lý do này. Họ sửa thông tin cơ sở thì cơ sở được gửi duyệt lại.</p>
      </ConfirmDialog>
    </article>
  );
}
