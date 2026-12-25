'use client';

// Date, grid and booking bar of one venue. The chosen date, court and time live in the URL
// (spec 12.4), so they survive a reload and the trip through the login page.
import type { CreateBookingRequest, VenueDetail } from '@courtbook/shared';
import { Check, Phone } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { EmptyState } from '@/components/empty-state';
import { ErrorState } from '@/components/error-state';
import { Button, buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { DateStrip } from '@/components/venue/date-strip';
import { useAvailability, useCreateBooking, useMyHolds, useQuote } from '@/lib/booking/api';
import { bookableDates } from '@/lib/booking/dates';
import {
  cheapestPrice,
  holdsCell,
  markOwnHolds,
  serverNow,
  toCourtCells,
  type CourtCells,
} from '@/lib/booking/grid-slots';
import { holdProblem, type HoldProblem } from '@/lib/booking/hold-problem';
import { rememberSeenTotal } from '@/lib/booking/seen-total';
import { noticeText, URL_PROBLEMS } from '@/lib/booking/messages';
import {
  parseBookingSelection,
  venueHref,
  type BookingSelection,
  type UrlProblem,
} from '@/lib/booking/params';
import {
  extendSelection,
  nextSelection,
  selectionFromLink,
  selectionPrice,
  shrinkSelection,
  type Selection,
} from '@/lib/booking/selection';
import { ApiError } from '@/lib/api';
import { authHref } from '@/lib/auth/return-path';
import { useCurrentUser } from '@/lib/auth/session';
import {
  formatDate,
  formatDateFromToday,
  formatDuration,
  formatMinute,
  formatMoney,
  formatTimeRangeOfDay,
  telHref,
} from '@/lib/format';
import { useMediaQuery } from '@/lib/use-media-query';
import { useNow } from '@/lib/use-now';
import { BookingBar } from './booking-bar';
import { OwnHold } from './own-hold';
import { CourtTabs } from './court-tabs';
import { CourtRowsGrid, HourRowsGrid } from './booking-grid';
import { GridLegend } from './legend';

const hasFreeCell = (court: CourtCells) => court.cells.some((cell) => cell.state === 'AVAILABLE');

export function BookingPanel({
  venue,
  today,
  urlProblem: initialUrlProblem,
}: {
  venue: VenueDetail;
  today: string;
  urlProblem?: UrlProblem;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const link = parseBookingSelection(Object.fromEntries(searchParams), today, venue).selection;
  const { date } = link;

  const availability = useAvailability(venue.id, date);
  const { data: user, isError: userFailed, refetch: refetchUser } = useCurrentUser();
  const myHolds = useMyHolds(user?.role === 'CUSTOMER');
  const holds = myHolds.data?.filter((held) => held.date === date) ?? [];
  const now = useNow(30_000);
  const courts = availability.data
    ? markOwnHolds(
        toCourtCells(
          availability.data.courts,
          availability.data.date,
          serverNow(availability.data.serverTime, availability.dataUpdatedAt, now),
        ),
        holds,
      )
    : null;

  // The selection is what the URL asks for, as far as the grid still allows it
  const linkCourt = courts?.find((court) => court.id === link.courtId);
  const selection = linkCourt ? selectionFromLink(link, linkCourt.cells) : null;

  const hold = useCreateBooking();
  const holding = hold.isPending || hold.isSuccess;
  // The button only locks with the next render: a double click would get through before that
  const pressed = useRef(false);
  const [problem, setProblem] = useState<HoldProblem | null>(null);
  const [notice, setNotice] = useState<React.ReactNode>(null);
  const [lost, setLost] = useState<{
    href: string;
    text: string;
    courtId?: string;
    startMinute: number;
    endMinute?: number;
  } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  // The page says why something from the link is gone, until the visitor does something
  const [urlProblem, setUrlProblem] = useState(initialUrlProblem);
  const [tab, setTab] = useState(link.courtId);
  const [showPast, setShowPast] = useState(false);
  const wide = useMediaQuery('(min-width: 48rem)');

  const replaceUrl = (next: Partial<BookingSelection>) =>
    window.history.replaceState(null, '', venueHref(venue.slug, next));

  /**
   * The selection as it is now, for event handlers. A second press can come before the page has
   * been drawn again, and `selection` is still the one of the last drawing. The URL is not: it
   * changes at once.
   */
  function latestSelection() {
    const params = Object.fromEntries(new URLSearchParams(window.location.search));
    const now = parseBookingSelection(params, today, venue).selection;
    const court = courts?.find((item) => item.id === now.courtId);
    return court && now.date === date ? selectionFromLink(now, court.cells) : null;
  }

  // A time from the URL that is over or taken (also while it was selected) is dropped and the
  // visitor is told. Old data may still say what was true before, so only fresh data decides, and
  // our own hold must not count as "taken".
  // Nor while it is still unknown which holds are our own
  const settled = courts !== null && !availability.isFetching && !holding && !myHolds.isFetching;
  const hasTime = link.startMinute !== undefined;
  const dropped = settled && hasTime && !selection ? venueHref(venue.slug, link) : null;
  if (dropped && dropped !== lost?.href) {
    const time = link.endMinute
      ? formatTimeRangeOfDay(link.startMinute!, link.endMinute)
      : `từ ${formatMinute(link.startMinute!)}`;
    const isPast = linkCourt?.cells.some(
      (cell) => cell.startMinute === link.startMinute && cell.state === 'PAST',
    );
    const text = isPast
      ? `Giờ ${time} đã qua nên đã bỏ chọn.`
      : `Giờ ${time}${linkCourt ? ` ở ${linkCourt.name}` : ''} không còn trống nên đã bỏ chọn.`;
    setLost({
      href: dropped,
      text,
      courtId: link.courtId,
      startMinute: link.startMinute!,
      endMinute: link.endMinute,
    });
  }

  // Keeps the URL honest: without a time that was dropped, and with the end of one that has only
  // a start (the link of a venue card)
  const correctedUrl = dropped
    ? venueHref(venue.slug, { date, courtId: link.courtId })
    : settled && selection && link.endMinute === undefined
      ? venueHref(venue.slug, { date, ...selection })
      : null;
  useEffect(() => {
    if (correctedUrl) window.history.replaceState(null, '', correctedUrl);
  }, [correctedUrl]);

  // Arriving with a time (from a venue card or after logging in): brings it into view once. Also
  // when it has just been dropped: the bar that says so only sticks while the grid is on screen
  const arriving = useRef(link.startMinute !== undefined);
  useEffect(() => {
    const time = selection ?? lost;
    if (!arriving.current || !time) return;
    const cell =
      document.querySelector(`[data-key="${time.courtId}:${time.startMinute}"]`) ??
      // Hours that are over are not drawn
      (lost && document.querySelector('[data-slot-cell]'));
    if (!cell) return;
    arriving.current = false;
    cell.scrollIntoView({ block: 'center', inline: 'nearest' });
  });

  /** Everything the visitor does starts from a clean bar. */
  function forgetMessages() {
    setProblem(null);
    setNotice(null);
    setLost(null);
    setUrlProblem(undefined);
    arriving.current = false;
  }

  function select(next: Selection, court: CourtCells, extra = '') {
    replaceUrl({ date, ...next });
    setTab(next.courtId);
    const total = formatMoney(selectionPrice(next, court.cells)).replace('đ', ' đồng');
    setAnnouncement(
      `${extra} Đã chọn ${court.name}, ${formatMinute(next.startMinute)} đến ${formatMinute(
        next.endMinute,
      )}, ${formatDuration(next.endMinute - next.startMinute)}, tạm tính ${total}.`.trim(),
    );
  }

  function pick(court: CourtCells, minute: number) {
    if (holding) return;
    const current = latestSelection();
    const result = nextSelection(current, { courtId: court.id, startMinute: minute }, court.cells);
    const text = result.notice ? noticeText(result.notice, result.selection) : '';
    const changed = result.selection !== current;
    if (changed) forgetMessages();
    const mine =
      result.notice?.kind === 'NOT_FREE' && result.notice.state === 'YOURS'
        ? holds.find((held) => holdsCell(held, court.id, minute))
        : undefined;
    setNotice(mine ? <OwnHold bookingId={mine.bookingId} /> : text || null);
    if (changed && result.selection) select(result.selection, court, text);
    else setAnnouncement(text);
  }

  function clear() {
    if (holding) return;
    forgetMessages();
    setAnnouncement('Đã bỏ chọn.');
    replaceUrl({ date, courtId: link.courtId });
    focusGrid(); // the bar with the focused button goes away
  }

  function pickDate(next: string) {
    forgetMessages();
    // Another day keeps the court. Its times may be taken there, so they are dropped
    replaceUrl({ date: next, courtId: tab });
  }

  const loginHref = authHref('/login', venueHref(venue.slug, { date, ...selection }));
  const request: CreateBookingRequest | null = selection ? { ...selection, date } : null;
  const selectionCourt = courts?.find((court) => court.id === selection?.courtId);
  const gridTotal =
    selection && selectionCourt ? selectionPrice(selection, selectionCourt.cells) : null;
  const quote = useQuote(request, gridTotal);

  // The total the customer saw first for this time. A change is told from that number, and the
  // checkout page learns the last one shown
  const range = request && Object.values(request).join();
  const [seen, setSeen] = useState<{ range: string; total: number } | null>(null);
  if (range && gridTotal !== null && seen?.range !== range) setSeen({ range, total: gridTotal });
  const shownTotal = quote.data?.totalAmount ?? gridTotal;

  function holdSelection() {
    const current = latestSelection();
    if (!current || holding || pressed.current) return;
    if (!user) return router.push(authHref('/login', venueHref(venue.slug, { date, ...current })));
    const body = { ...current, date };
    const court = courts!.find((item) => item.id === current.courtId)!;
    // What the bar says, unless a press that is not drawn yet has moved the time
    const total =
      Object.values(body).join() === range ? shownTotal! : selectionPrice(current, court.cells);
    setProblem(null);
    pressed.current = true;
    hold.mutate(body, {
      onSuccess(booking) {
        rememberSeenTotal(booking.id, total);
        router.push(`/checkout/${booking.id}`);
      },
      onError(error) {
        pressed.current = false;
        const next = holdProblem(error as ApiError);
        setProblem(next);
        if (next.dropSelection) {
          replaceUrl({ date, courtId: body.courtId });
          focusGrid(); // the button goes away with the selection
        }
        if (!next.mayBeHeld) void availability.refetch();
        if (next.reloadVenue) router.refresh();
      },
    });
  }

  const activeCourt =
    courts?.find((court) => court.id === tab) ?? courts?.find(hasFreeCell) ?? courts?.[0];
  const dates = bookableDates(today);
  const nextDate = dates[dates.indexOf(date) + 1];

  const gridProps = {
    openMinute: availability.data?.openMinute ?? venue.openMinute,
    closeMinute: availability.data?.closeMinute ?? venue.closeMinute,
    selection,
    onPick: pick,
    onClear: clear,
  };

  // What the bar says about the chosen time, also while the grid is still on its way
  const barCourt = selectionCourt ?? venue.courts.find((court) => court.id === link.courtId);
  const barTime = selection
    ? formatTimeRangeOfDay(selection.startMinute, selection.endMinute)
    : !courts && link.startMinute !== undefined
      ? link.endMinute
        ? formatTimeRangeOfDay(link.startMinute, link.endMinute)
        : `từ ${formatMinute(link.startMinute)}`
      : undefined;
  // The time dropped on the way here is often the visitor's own, back from the checkout page
  const lostToMe =
    lost && holds.find((held) => holdsCell(held, lost.courtId ?? '', lost.startMinute));
  const shownNotice =
    notice ??
    (lostToMe && <OwnHold bookingId={lostToMe.bookingId} />) ??
    (lost && (
      <>
        <p>{lost.text}</p>
        {/* It may be the customer's own hold, when the list that would tell could not be read */}
        {myHolds.isError && (
          <Link
            href="/me/bookings"
            className={buttonVariants({ variant: 'link', className: 'px-0' })}
          >
            Nếu chính bạn đang giữ giờ này, xem Đơn của tôi
          </Link>
        )}
      </>
    ));
  const showBar = Boolean(barTime || problem || shownNotice);

  const legend = courts && (
    <GridLegend
      priceNote={wide}
      sports={[...new Set(courts.map((court) => court.sport))]}
      states={new Set(courts.flatMap((court) => court.cells.map((cell) => cell.state)))}
      hasPeak={courts.some((court) => {
        const cheapest = cheapestPrice(court.cells);
        return court.cells.some((cell) => cell.price !== null && cell.price > cheapest!);
      })}
    />
  );

  return (
    <div className="flex flex-col gap-4">
      {urlProblem && <p role="status">{URL_PROBLEMS[urlProblem]}</p>}
      <DateStrip
        today={today}
        selected={date}
        onPick={pickDate}
        days={dates.map((day) => ({
          date: day,
          href: venueHref(venue.slug, { date: day, courtId: tab }),
        }))}
      />
      <p className="sr-only" aria-live="polite">
        {lostToMe ? 'Bạn đang giữ giờ này, chưa trả cọc.' : (lost?.text ?? announcement)}
      </p>

      {!courts ? (
        availability.isError ? (
          <div className="flex flex-col items-start gap-3">
            <ErrorState
              message={`Chưa tải được giờ trống ${formatDate(date)}. ${availability.error.message}`}
              onRetry={() => void availability.refetch()}
              pending={availability.isFetching}
            />
            <p>
              Bạn cũng có thể gọi{' '}
              <a
                href={telHref(venue.phone)}
                className="inline-flex min-h-11 items-center gap-1 font-medium text-primary underline underline-offset-4"
              >
                <Phone aria-hidden="true" className="size-4" strokeWidth={1.75} />
                {venue.phone}
              </a>{' '}
              để hỏi giờ.
            </p>
          </div>
        ) : (
          <GridSkeleton venue={venue} />
        )
      ) : (
        <>
          {availability.isError && (
            <div role="alert" className="flex flex-wrap items-center gap-2">
              <p>Chưa cập nhật được giờ trống. Lưới dưới đây có thể đã cũ.</p>
              <Button variant="outline" onClick={() => void availability.refetch()}>
                Cập nhật
              </Button>
            </div>
          )}
          {!courts.some(hasFreeCell) && (
            <EmptyState
              action={
                nextDate && (
                  <Button onClick={() => pickDate(nextDate)}>
                    Xem {formatDateFromToday(nextDate, today)}
                  </Button>
                )
              }
            >
              Ngày này không còn giờ nào đặt được: sân đã kín, đã qua giờ hoặc chưa mở.
            </EmptyState>
          )}
          {/* On a phone the grid comes first: a newcomer should see hours and prices at once */}
          {wide && legend}
          {wide && !selection && courts.some(hasFreeCell) && (
            <p>Chạm vào một ô trống để chọn giờ. Mỗi lần đặt từ 1 đến 4 giờ.</p>
          )}
          {wide ? (
            <CourtRowsGrid key={date} date={date} courts={courts} {...gridProps} />
          ) : (
            activeCourt && (
              <CourtTabs
                caption="Giá trong ô là giá mỗi 30 phút. Đặt 1–4 giờ."
                courts={courts.map((court) => ({
                  id: court.id,
                  name: court.name,
                  sport: court.sport,
                  note: (
                    <>
                      {selection?.courtId === court.id && (
                        <>
                          <Check aria-hidden="true" className="size-4 shrink-0" strokeWidth={2} />
                          <span className="sr-only">(đang chọn giờ)</span>
                        </>
                      )}
                      {!hasFreeCell(court) && (
                        <span className="type-caption font-normal">(kín)</span>
                      )}
                    </>
                  ),
                }))}
                activeId={activeCourt.id}
                onChange={(courtId) => {
                  setTab(courtId);
                  setNotice(null);
                  // A selection on another court stays in the URL until a new one replaces it
                  if (!selection) replaceUrl({ date, courtId });
                }}
              >
                <HourRows
                  key={date}
                  court={activeCourt}
                  others={courts.filter((court) => court !== activeCourt && hasFreeCell(court))}
                  showPast={showPast}
                  onTogglePast={() => setShowPast((value) => !value)}
                  {...gridProps}
                />
              </CourtTabs>
            )
          )}
          {!wide && legend}
        </>
      )}

      {showBar && (
        <BookingBar
          // Without a grid there is nothing to stick to: it would only cover the loading or error
          pinned={courts !== null}
          problem={problem}
          notice={shownNotice}
          loginHref={loginHref}
          selection={
            barTime && barCourt
              ? { courtName: barCourt.name, day: formatDate(date), time: barTime }
              : undefined
          }
          order={
            selection && selectionCourt
              ? {
                  minutes: selection.endMinute - selection.startMinute,
                  estimate: gridTotal!,
                  previousTotal: seen?.total,
                  quote: quote.data,
                  quoteError: quote.error?.message,
                  onRetryQuote: () => void quote.refetch(),
                  onShorter: stepTo(shrinkSelection, selectionCourt),
                  onLonger: stepTo(
                    (current) => extendSelection(current, selectionCourt.cells),
                    selectionCourt,
                  ),
                  onClear: clear,
                }
              : undefined
          }
          action={{
            user,
            userFailed,
            onRetryUser: () => void refetchUser(),
            holding,
            onHold: holdSelection,
          }}
        />
      )}
    </div>
  );

  /** A stepper button: disabled when the drawn selection has no such step. */
  function stepTo(step: (current: Selection) => Selection | null, court: CourtCells) {
    if (!selection || !step(selection) || holding) return undefined;
    return () => {
      const current = latestSelection();
      const next = current && step(current);
      if (!next) return;
      forgetMessages();
      select(next, court);
    };
  }
}

const focusGrid = () =>
  document.querySelector<HTMLElement>('[data-slot-cell][tabindex="0"]')?.focus();

/** On a phone one court is shown at a time (spec 12.3). */
function HourRows({
  court,
  others,
  showPast,
  onTogglePast,
  ...gridProps
}: Omit<React.ComponentProps<typeof HourRowsGrid>, 'fromHour'> & {
  /** Other courts that still have something free */
  others: CourtCells[];
  showPast: boolean;
  onTogglePast: () => void;
}) {
  const firstHour = Math.floor(gridProps.openMinute / 60);
  // Late in the day most rows are over. Starting at the first one that is not saves scrolling
  const current = court.cells.find((cell) => cell.state !== 'PAST');
  const currentHour = current ? Math.floor(current.startMinute / 60) : firstHour;
  const hidden = currentHour - firstHour;

  return (
    <>
      {!hasFreeCell(court) && others.length > 0 && (
        <p>
          {court.name} không còn giờ trống. Còn trống ở: {others.map((o) => o.name).join(', ')}.
        </p>
      )}
      {hidden > 0 && (
        <Button variant="outline" className="self-start" onClick={onTogglePast}>
          {showPast
            ? 'Ẩn giờ đã qua'
            : `Hiện giờ đã qua (từ ${formatMinute(gridProps.openMinute)})`}
        </Button>
      )}
      <HourRowsGrid court={court} fromHour={showPast ? firstHour : currentHour} {...gridProps} />
    </>
  );
}

/** About the size of the grid, so that the page does not jump when it arrives. */
function GridSkeleton({ venue }: { venue: VenueDetail }) {
  const hours = Math.ceil((venue.closeMinute - venue.openMinute) / 60);
  return (
    <div role="status" className="flex flex-col gap-3">
      <span className="sr-only">Đang tải giờ trống</span>
      <Skeleton className="h-16" />
      <Skeleton className="md:hidden" style={{ height: `${Math.min(hours, 12) * 3 + 2}rem` }} />
      <Skeleton
        className="hidden md:block"
        style={{ height: `${venue.courts.length * 3.5 + 2}rem` }}
      />
    </div>
  );
}
