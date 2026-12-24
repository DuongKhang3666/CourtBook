'use client';

import type { OwnerCourt } from '@courtbook/shared';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EmptyState } from '@/components/empty-state';
import { FormError } from '@/components/form/form-error';
import { Button, buttonVariants } from '@/components/ui/button';
import { ApiError } from '@/lib/api';
import { useSingleFlight } from '@/lib/forms/single-flight';
import { useUpdateCourt } from '@/lib/owner/api';
import { SPORT_BORDERS, SPORT_LABELS } from '@/lib/venues/sports';
import { CourtForm } from './court-form';
import { useVenue } from './venue-shell';

export function CourtsPanel() {
  const venue = useVenue();

  return (
    <div className="flex max-w-xl flex-col gap-5">
      {venue.courts.length === 0 ? (
        <EmptyState>
          Cơ sở chưa có sân nào. Thêm sân ở dưới, rồi nhập giá ở tab Bảng giá.
        </EmptyState>
      ) : (
        <ul className="flex flex-col gap-3">
          {venue.courts.map((court) => (
            <li key={court.id}>
              <CourtCard venueId={venue.id} court={court} />
            </li>
          ))}
        </ul>
      )}
      <section
        aria-labelledby="add-court"
        className="flex flex-col gap-3 rounded-lg border border-court-cover bg-card p-4"
      >
        <h2 id="add-court" className="type-section-title">
          Thêm sân
        </h2>
        <CourtForm venueId={venue.id} />
      </section>
    </div>
  );
}

function CourtCard({ venueId, court }: { venueId: string; court: OwnerCourt }) {
  const update = useUpdateCourt(venueId);
  const once = useSingleFlight();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);

  // The form goes away: the focus returns to the button that opened it
  useEffect(() => {
    if (wasEditing.current && !editing) editButton.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  const setActive = (isActive: boolean) =>
    once(async () => {
      try {
        await update.mutateAsync({ id: court.id, isActive });
      } catch {
        // Shown below from `update.error`
      }
      setConfirming(false);
    });

  return (
    <article
      aria-label={court.name}
      className={`flex flex-col gap-3 rounded-lg border border-l-4 bg-card p-4 ${SPORT_BORDERS[court.sport]}`}
    >
      {editing ? (
        <CourtForm venueId={venueId} court={court} onDone={() => setEditing(false)} />
      ) : (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <h2 className="type-section-title min-w-0 wrap-anywhere">{court.name}</h2>
            <p className="font-medium">{court.isActive ? 'Đang mở' : 'Đã tắt'}</p>
          </div>
          <p className="type-caption text-muted-foreground">{SPORT_LABELS[court.sport]}</p>
          {court.priceRules.length === 0 && (
            <p className="font-medium text-warning">Chưa có giá, khách không đặt được.</p>
          )}
          {update.error instanceof ApiError && <FormError error={update.error} />}
          <div className="flex flex-wrap gap-2">
            <Button ref={editButton} variant="outline" onClick={() => setEditing(true)}>
              Sửa<span className="sr-only"> {court.name}</span>
            </Button>
            <Link
              href={`/owner/venues/${venueId}/prices?court=${court.id}`}
              prefetch={false}
              className={buttonVariants({ variant: 'outline' })}
            >
              Bảng giá<span className="sr-only"> {court.name}</span>
            </Link>
            <Button
              variant="outline"
              disabled={update.isPending}
              focusableWhenDisabled
              onClick={() => (court.isActive ? setConfirming(true) : void setActive(true))}
            >
              {court.isActive ? 'Tắt sân' : 'Bật lại'}
              <span className="sr-only"> {court.name}</span>
            </Button>
          </div>
        </>
      )}
      <ConfirmDialog
        open={confirming}
        title={`Tắt ${court.name}?`}
        confirmLabel="Tắt sân"
        destructive
        pending={update.isPending}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void setActive(false)}
      >
        <p>Khách không đặt được giờ mới trên sân này.</p>
        <p>Đơn đã đặt vẫn được giữ, bạn vẫn cần phục vụ khách. Bật lại được bất cứ lúc nào.</p>
      </ConfirmDialog>
    </article>
  );
}
