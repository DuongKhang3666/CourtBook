// What a customer needs to know about one booking, on the checkout and on the detail page
import type { Booking, BookingStatus } from '@courtbook/shared';
import Link from 'next/link';
import { MANUAL_REFUND_NOTE, moneyLines, moneyOf } from '@/lib/booking/money';
import { cancellationPolicy } from '@/lib/booking/status';
import {
  formatDate,
  formatDuration,
  formatMoney,
  formatTimeRange,
  telHref,
  vietnamMoment,
} from '@/lib/format';
import { SPORT_LABELS } from '@/lib/venues/sports';

export function BookingFacts({ booking, status }: { booking: Booking; status: BookingStatus }) {
  const { venue, court, startAt, endAt, code } = booking;
  const minutes = (Date.parse(endAt) - Date.parse(startAt)) / 60_000;
  // Nothing is left to pay at the venue for a booking that is over or called off
  const isOn = status === 'PENDING_PAYMENT' || status === 'CONFIRMED';

  return (
    <div className="flex flex-col gap-4 rounded-lg border border-court-cover bg-card p-4">
      <dl className="flex flex-col gap-3">
        <Fact label="Cơ sở">
          <Link
            href={`/venues/${venue.slug}`}
            className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4"
          >
            {venue.name}
          </Link>
          <span className="block">
            {venue.address}, {venue.district}, {venue.city}
          </span>
          <a
            href={telHref(venue.phone)}
            className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4"
          >
            {venue.phone}
          </a>
        </Fact>
        <Fact label="Sân">
          {court.name} ({SPORT_LABELS[court.sport].toLowerCase()})
        </Fact>
        <Fact label="Thời gian">
          <strong className="type-section-title block tabular-nums">
            {formatTimeRange(startAt, endAt)}
          </strong>
          {formatDate(vietnamMoment(startAt).date)}, {formatDuration(minutes)}
        </Fact>
        <Fact label="Mã đơn">
          <span className="tabular-nums">{code}</span>
        </Fact>
        {booking.note && <Fact label="Ghi chú">{booking.note}</Fact>}
      </dl>
      <dl className="flex flex-col gap-1 border-t border-court-cover pt-3 tabular-nums">
        <Money label="Tổng tiền" amount={booking.totalAmount} />
        <Money label="Tiền cọc trả online" amount={booking.depositAmount} strong />
        {isOn && <Money label="Trả tại sân" amount={booking.payAtVenueAmount} />}
      </dl>
      {/* Before anything is paid the pay button says it all */}
      {status !== 'PENDING_PAYMENT' && (
        <div className="flex flex-col gap-1 border-t border-court-cover pt-3 font-medium tabular-nums">
          {moneyLines(booking, status).map((line) => (
            <p key={line}>{line}</p>
          ))}
          {moneyOf(booking.payments).refundPending > 0 && (
            <p className="type-caption font-normal text-muted-foreground">{MANUAL_REFUND_NOTE}</p>
          )}
        </div>
      )}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="type-caption text-muted-foreground">{label}</dt>
      <dd className="min-w-0 wrap-anywhere">{children}</dd>
    </div>
  );
}

function Money({ label, amount, strong }: { label: string; amount: number; strong?: boolean }) {
  return (
    <div
      className={`flex flex-wrap items-baseline justify-between gap-x-3 ${strong ? 'text-lg font-semibold' : ''}`}
    >
      <dt>{label}</dt>
      <dd>{formatMoney(amount)}</dd>
    </div>
  );
}

export function CancellationPolicy({ startAt, now }: { startAt: string; now: number }) {
  return (
    <section aria-labelledby="policy" className="flex flex-col gap-2">
      <h2 id="policy" className="type-section-title">
        Chính sách hủy
      </h2>
      <ul className="flex list-disc flex-col gap-1 pl-5">
        {cancellationPolicy(startAt, now).map(({ text, passed }) => (
          <li key={text} className={passed ? 'text-muted-foreground' : undefined}>
            {passed && <span className="font-medium">Đã qua: </span>}
            {text}
          </li>
        ))}
      </ul>
      <p className="type-caption text-muted-foreground">
        Mức hoàn tính trên tiền cọc đã trả. Chủ sân hủy thì bạn được hoàn đủ.
      </p>
    </section>
  );
}
