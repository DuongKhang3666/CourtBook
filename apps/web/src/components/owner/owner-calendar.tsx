'use client';

// The calendar of one venue (spec 12.5). What is shown and what is opened live in the address, so
// "Back" closes the panel and a reload stays where it was.
import type { CalendarResponse, OwnerBooking, OwnerVenueListResponse } from '@courtbook/shared';
import { cn } from 'cn';
import { ArrowLeft, ChevronLeft, ChevronRight, X } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { CourtTabs } from '@/components/booking/court-tabs';
import { EmptyState } from '@/components/empty-state';
import { ErrorState } from '@/components/error-state';
import { Field } from '@/components/form/field';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  addDays,
  dayAndMonth,
  dayTitle,
  formatDateFromToday,
  formatDeadline,
  formatMoney,
  formatTimeRangeOfDay,
  todayInVietnam,
} from '@/lib/format';
import { useCalendar, useOwnerVenues } from '@/lib/owner/api';
import {
  calendarHref,
  parseCalendar,
  placeBooking,
  shownMinutes,
  weekOf,
  type CalendarState,
  type PickedRange,
} from '@/lib/owner/calendar';
import { useMediaQuery } from '@/lib/use-media-query';
import { useNow } from '@/lib/use-now';
import { FREE_REASONS, type OwnerPlace } from './calendar-cells';
import { CourtRowsCalendar, HourRowsCalendar, WeekCalendar, type GridData } from './calendar-grid';
import { NewEntryForm, type EntryKind } from './new-entry-form';
import { OwnerBookingPanel } from './owner-booking-panel';

type Venue = OwnerVenueListResponse['items'][number];

export function OwnerCalendar() {
  const venues = useOwnerVenues();

  return (
    <div className="flex flex-col gap-4">
      <h1 className="type-page-title">Lịch sân</h1>
      {venues.data ? (
        venues.data.items.length > 0 ? (
          <VenueCalendar venues={venues.data.items} />
        ) : (
          <EmptyState
            action={
              <Link href="/owner/venues/new" className={buttonVariants()}>
                Thêm cơ sở
              </Link>
            }
          >
            Bạn chưa có cơ sở nào. Thêm cơ sở và sân để bắt đầu nhận đơn.
          </EmptyState>
        )
      ) : venues.error ? (
        <ErrorState
          message={venues.error.message}
          onRetry={() => void venues.refetch()}
          pending={venues.isFetching}
        />
      ) : (
        <CalendarSkeleton />
      )}
    </div>
  );
}

function CalendarSkeleton() {
  return (
    <div role="status" className="flex flex-col gap-3">
      <span className="sr-only">Đang tải lịch</span>
      <Skeleton className="h-11 max-w-80" />
      <Skeleton className="h-80" />
    </div>
  );
}

function VenueCalendar({ venues }: { venues: Venue[] }) {
  const params = useSearchParams();
  const now = useNow(30_000);
  const today = todayInVietnam(new Date(now));
  // Week view needs room, the panel beside the grid needs more
  const wide = useMediaQuery('(min-width: 48rem)');
  const beside = useMediaQuery('(min-width: 64rem)');

  const state = parseCalendar(params, today);
  const venue =
    venues.find((item) => item.id === state.venueId) ??
    venues.find((item) => item.status === 'ACTIVE') ??
    venues[0]!;
  const view = wide ? state.view : 'day';
  const days = view === 'week' ? weekOf(state.date) : [state.date];
  const calendar = useCalendar(venue.id, days[0]!, days.at(-1)!);

  const panelId = state.bookingId ?? (state.add ? 'new' : null);
  const [notice, setNotice] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  /** What the form for a free time has chosen, so that the grid marks all of it */
  const [picked, setPicked] = useState<PickedRange | null>(null);
  /** The panel was opened here, so "Back" closes it again */
  const pushed = useRef(false);
  /** The cell to give the focus back to */
  const lastKey = useRef<string | null>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (!panelId && wasOpen.current && lastKey.current) {
      document.querySelector<HTMLElement>(`[data-key="${lastKey.current}"]`)?.focus();
    }
    wasOpen.current = panelId !== null;
  }, [panelId]);

  function go(patch: Partial<CalendarState>, mode: 'push' | 'replace' = 'replace') {
    const href = calendarHref({ ...state, venueId: venue.id, ...patch }, today);
    window.history[mode === 'push' ? 'pushState' : 'replaceState'](null, '', href);
  }

  /** Another venue, day or view: what was opened belongs to the old one */
  function show(patch: Partial<CalendarState>) {
    pushed.current = false;
    setNotice(null);
    setHint(null);
    go({ add: null, bookingId: null, ...patch });
  }

  function open(patch: Pick<CalendarState, 'add' | 'bookingId'>) {
    setNotice(null);
    setHint(null);
    if (panelId) return go(patch);
    pushed.current = true;
    go(patch, 'push');
  }

  function close() {
    if (!panelId) return;
    if (!pushed.current) return go({ add: null, bookingId: null });
    pushed.current = false;
    window.history.back();
  }

  function pick({ court, date, minute, cell }: NonNullable<OwnerPlace>) {
    lastKey.current = `${court.id}:${date}:${minute}`;
    if (cell.kind === 'booking') open({ add: null, bookingId: cell.booking.id });
    else if (cell.kind === 'free' || cell.kind === 'started' || cell.kind === 'block-only') {
      open({ add: { courtId: court.id, date, minute }, bookingId: null });
    } else setHint(FREE_REASONS[cell.kind].long);
  }

  function created(booking: OwnerBooking, kind: EntryKind) {
    const { date, startMinute, endMinute } = placeBooking(booking);
    const time = `${formatTimeRangeOfDay(startMinute, endMinute)} ${formatDateFromToday(date, today)}`;
    setNotice(
      kind === 'walk-in'
        ? `Đã tạo đơn ${booking.code} cho ${booking.customerName}, ${time}. Thu ${formatMoney(booking.totalAmount)} tại sân.`
        : `Đã khóa ${time}.`,
    );
    close();
  }

  const step = view === 'week' ? 7 : 1;
  const unit = view === 'week' ? 'Tuần' : 'Ngày';
  const panelOnly = panelId !== null && !beside;

  let panel: React.ReactNode = null;
  if (panelId) {
    const data = calendar.data;
    const booking = data?.bookings.find((item) => item.id === state.bookingId);
    panel = (
      <Panel
        id={panelId}
        title={state.bookingId ? 'Chi tiết đơn' : 'Giờ trống'}
        beside={beside}
        onClose={close}
      >
        {!data ? (
          <CalendarSkeleton />
        ) : state.add ? (
          data.courts.some((court) => court.id === state.add!.courtId && court.isActive) &&
          venue.status === 'ACTIVE' ? (
            <NewEntryForm
              calendar={data}
              at={state.add}
              today={today}
              now={now}
              onCourtChange={(courtId) => go({ add: { ...state.add!, courtId } })}
              onRangeChange={setPicked}
              onDone={created}
              onCancel={close}
            />
          ) : (
            <p>Sân này không nhận thêm đơn.</p>
          )
        ) : booking ? (
          <OwnerBookingPanel
            key={booking.id}
            booking={placeBooking(booking)}
            courtName={data.courts.find((court) => court.id === booking.courtId)?.name ?? ''}
            today={today}
            now={now}
            onDone={(message, action) => {
              setNotice(message);
              // A cancelled booking leaves the calendar, a missed one stays
              if (action === 'cancel') close();
            }}
          />
        ) : (
          <p>Đơn này không còn trên lịch.</p>
        )}
      </Panel>
    );
  }

  return (
    <>
      {/* Stays in place while a narrow screen shows the panel alone */}
      <p role="status" className="font-medium wrap-anywhere empty:sr-only">
        {notice}
      </p>
      {panelOnly ? (
        panel
      ) : (
        <>
          <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-end">
            <div className="md:w-72">
              <Field label="Cơ sở">
                {(field) => (
                  <Select
                    {...field}
                    value={venue.id}
                    onChange={(event) => show({ venueId: event.target.value, courtId: null })}
                  >
                    {venues.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon"
                aria-label={`${unit} trước`}
                onClick={() => show({ date: addDays(state.date, -step) })}
              >
                <ChevronLeft aria-hidden="true" />
              </Button>
              <DateInput value={state.date} onPick={(date) => show({ date })} />
              <Button
                variant="outline"
                size="icon"
                aria-label={`${unit} sau`}
                onClick={() => show({ date: addDays(state.date, step) })}
              >
                <ChevronRight aria-hidden="true" />
              </Button>
              <Button variant="outline" className="px-3" onClick={() => show({ date: today })}>
                Hôm nay
              </Button>
            </div>
            {wide && (
              <div role="group" aria-label="Kiểu xem" className="flex gap-1">
                {(['day', 'week'] as const).map((item) => (
                  <Button
                    key={item}
                    variant="outline"
                    aria-pressed={view === item}
                    className="aria-pressed:border-2 aria-pressed:border-ink aria-pressed:bg-ball"
                    onClick={() => show({ view: item })}
                  >
                    {item === 'day' ? 'Theo ngày' : 'Theo tuần'}
                  </Button>
                ))}
              </div>
            )}
          </div>
          <h2 className="type-section-title">
            {view === 'week'
              ? `Tuần ${dayAndMonth(days[0]!)} đến ${dayAndMonth(days[6]!)}`
              : dayTitle(state.date, today)}
          </h2>
          {venue.status !== 'ACTIVE' && (
            <p className="rounded-lg border-2 border-warning bg-card p-3">
              Cơ sở này chưa hoạt động nên không tạo được đơn hay khóa giờ.{' '}
              <Link href={`/owner/venues/${venue.id}`} className="underline underline-offset-4">
                Xem trạng thái cơ sở
              </Link>
            </p>
          )}
          <div
            className={cn(
              panel && 'grid grid-cols-[minmax(0,1fr)_22rem] items-start gap-4',
              'min-w-0',
            )}
          >
            <div className="flex min-w-0 flex-col gap-2">
              {calendar.data ? (
                <>
                  {calendar.error && (
                    <p role="alert" className="text-destructive">
                      Không làm mới được lịch. Đang hiện dữ liệu lúc{' '}
                      {formatDeadline(new Date(calendar.dataUpdatedAt).toISOString())}.
                    </p>
                  )}
                  <CalendarGrid
                    calendar={calendar.data}
                    view={view}
                    wide={wide}
                    days={days}
                    today={today}
                    now={now}
                    venueActive={venue.status === 'ACTIVE'}
                    state={state}
                    picked={picked}
                    onCourtChange={(courtId) => show({ courtId })}
                    onPick={pick}
                    onClear={close}
                  />
                </>
              ) : calendar.error ? (
                <ErrorState
                  message={calendar.error.message}
                  onRetry={() => void calendar.refetch()}
                  pending={calendar.isFetching}
                />
              ) : (
                <CalendarSkeleton />
              )}
              <p role="status" className="empty:sr-only">
                {hint}
              </p>
            </div>
            {panel}
          </div>
        </>
      )}
    </>
  );
}

/**
 * A date typed by hand passes through half typed values, such as the year 0002. The input keeps
 * those itself: writing the old date back would break the typing.
 */
function DateInput({ value, onPick }: { value: string; onPick: (date: string) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <Input
      type="date"
      aria-label="Ngày"
      className="w-40 min-w-0 shrink"
      value={typed ?? value}
      onChange={(event) => {
        const date = event.target.value;
        setTyped(date);
        if (date >= '2000') onPick(date);
      }}
      onBlur={() => setTyped(null)}
    />
  );
}

/** Beside the grid on wide screens, in its place on narrow ones. */
function Panel({
  id,
  title,
  beside,
  onClose,
  children,
}: {
  /** Changes with what the panel is about, which then gets the focus */
  id: string;
  title: string;
  beside: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [id]);

  return (
    <section
      aria-label={title}
      className={cn(
        'flex min-w-0 flex-col gap-3',
        beside &&
          'sticky top-4 max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-lg border-2 border-ink bg-ground p-4',
      )}
    >
      {!beside && (
        <Button variant="ghost" className="self-start px-2" onClick={onClose}>
          <ArrowLeft aria-hidden="true" />
          Quay lại lịch
        </Button>
      )}
      <div className="flex items-center justify-between gap-2">
        <h2 ref={heading} tabIndex={-1} className="type-section-title">
          {title}
        </h2>
        {beside && (
          <Button variant="ghost" size="icon" aria-label="Đóng" onClick={onClose}>
            <X aria-hidden="true" />
          </Button>
        )}
      </div>
      {children}
    </section>
  );
}

function CalendarGrid({
  calendar,
  view,
  wide,
  days,
  today,
  now,
  venueActive,
  state,
  picked,
  onCourtChange,
  onPick,
  onClear,
}: {
  calendar: CalendarResponse;
  view: CalendarState['view'];
  wide: boolean;
  days: string[];
  today: string;
  now: number;
  venueActive: boolean;
  state: CalendarState;
  picked: PickedRange | null;
  onCourtChange: (courtId: string) => void;
  onPick: GridData['onPick'];
  onClear: () => void;
}) {
  const { courts, openMinute, closeMinute, venueId } = calendar;
  if (courts.length === 0) {
    return (
      <EmptyState
        action={
          <Link href={`/owner/venues/${venueId}/courts`} className={buttonVariants()}>
            Thêm sân
          </Link>
        }
      >
        Cơ sở này chưa có sân đang hoạt động, và không có đơn nào trong những ngày này.
      </EmptyState>
    );
  }

  const bookings = calendar.bookings.map(placeBooking);
  const data: GridData = {
    openMinute,
    closeMinute,
    minutes: shownMinutes(calendar, bookings),
    bookings,
    venueActive,
    today,
    now,
    state,
    picked,
    onPick,
    onClear,
  };
  const court = courts.find((item) => item.id === state.courtId) ?? courts[0]!;

  return (
    <>
      {wide && view === 'day' ? (
        <CourtRowsCalendar key={days[0]} {...data} courts={courts} date={days[0]!} />
      ) : (
        <CourtTabs
          courts={courts.map((item) => ({
            id: item.id,
            name: item.name,
            sport: item.sport,
            note: !item.isActive && <span className="type-caption font-normal">(đã tắt)</span>,
          }))}
          activeId={court.id}
          onChange={onCourtChange}
        >
          {view === 'week' ? (
            <WeekCalendar {...data} court={court} days={days} />
          ) : (
            <HourRowsCalendar {...data} court={court} date={days[0]!} />
          )}
        </CourtTabs>
      )}
      <Legend />
    </>
  );
}

function Legend() {
  const items = [
    {
      label: 'Trống, chạm để tạo đơn hoặc khóa giờ',
      className: 'border border-line bg-court-badminton',
    },
    { label: 'Có đơn', className: 'border-2 border-ink bg-card' },
    { label: 'Đã chơi', className: 'border-2 border-ink bg-court-cover' },
    { label: 'Đã khóa', className: 'border-2 border-ink bg-court-cover bg-hatch' },
    { label: 'Đang trả tiền', className: 'border-2 border-dashed border-ink bg-card' },
    {
      label: 'Đã bắt đầu, còn ghi đơn được',
      className: 'border-2 border-court-badminton bg-ground',
    },
    {
      label: 'Không nhận đơn (đã qua, đóng cửa)',
      className: 'border border-muted-foreground bg-ground',
    },
  ];
  return (
    <ul aria-label="Chú giải" className="type-caption flex flex-wrap gap-x-4 gap-y-1">
      {items.map(({ label, className }) => (
        <li key={label} className="flex items-center gap-1.5">
          <span aria-hidden="true" className={cn('size-4 shrink-0', className)} />
          {label}
        </li>
      ))}
    </ul>
  );
}
