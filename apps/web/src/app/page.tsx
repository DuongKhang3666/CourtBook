import type { VenueListResponse } from '@courtbook/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { cache, Suspense } from 'react';
import { EmptyState } from '@/components/empty-state';
import { ServerErrorState } from '@/components/server-error-state';
import { buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ChooseDate } from '@/components/venue/choose-date';
import { DateSelect } from '@/components/venue/date-select';
import { DistrictField } from '@/components/venue/district-field';
import { SearchForm } from '@/components/venue/search-form';
import { VenueGrid, VenueGridSkeleton } from '@/components/venue/venue-grid';
import { WakingNotice } from '@/components/waking-notice';
import { addDays, formatDate, todayInVietnam } from '@/lib/format';
import { venuesHref } from '@/lib/venues/filters';
import { getVenues, load, type Loaded } from '@/lib/venues/server-api';

export const metadata: Metadata = {
  title: { absolute: 'CourtBook: tìm sân cầu lông và pickleball còn trống' },
  description:
    'Xem cơ sở cầu lông và pickleball còn giờ trống hôm nay, giá mỗi giờ và giờ bắt đầu gần nhất.',
};

const HOME_LIMIT = 6;

// The function may wait for a sleeping API (lib/venues/server-api.ts) and then render
export const maxDuration = 90;

export default async function HomePage() {
  // Render for each request: "today" and the free hours must not be fixed at build time
  await connection();
  const today = todayInVietnam();

  return (
    <div className="flex flex-col gap-6 md:gap-8">
      <div className="flex flex-col gap-3">
        <h1 className="type-page-title">Tìm sân còn trống</h1>
        <SearchForm
          today={today}
          filters={{}}
          districtId="search-district"
          districtField={<DistrictField id="search-district" />}
          dateField={
            <>
              <DateSelect today={today} selected={today} />
              <Suspense fallback={null}>
                <ShownDay today={today} />
              </Suspense>
            </>
          }
        />
      </div>
      <Suspense
        fallback={
          <div className="flex flex-col gap-3">
            <WakingNotice />
            <Skeleton className="h-7 w-64" />
            <VenueGridSkeleton count={3} />
          </div>
        }
      >
        <FreeVenues today={today} />
      </Suspense>
    </div>
  );
}

/** Asked once per request, for the list and for the date box. */
const venuesOn = cache((date: string) => load(getVenues({ date, limit: HOME_LIMIT })));

/** The day the home page shows: tomorrow once nothing is free today. */
async function shownDay(today: string) {
  const { data } = await venuesOn(today);
  return data?.total === 0 ? addDays(today, 1) : today;
}

/**
 * Waits for the API beside the date box, not around it: swapping the box for one with another
 * default would throw away what the visitor chose while waiting.
 */
async function ShownDay({ today }: { today: string }) {
  return <ChooseDate today={today} date={await shownDay(today)} />;
}

/**
 * The API filters by day, not by hour, and gives the earliest free times. So the heading says
 * "today", never "tonight". When nothing is left today, tomorrow is shown instead.
 */
async function FreeVenues({ today }: { today: string }) {
  const tomorrow = await shownDay(today);
  if (tomorrow === today) {
    return <DayVenues day="hôm nay" date={today} result={await venuesOn(today)} />;
  }

  const tomorrowList = await venuesOn(tomorrow);
  return (
    <DayVenues
      day="ngày mai"
      date={tomorrow}
      result={tomorrowList}
      note="Hôm nay không còn cơ sở nào trống từ 1 giờ trở lên."
    />
  );
}

function DayVenues({
  day,
  date,
  result,
  note,
}: {
  day: string;
  date: string;
  result: Loaded<VenueListResponse>;
  note?: string;
}) {
  return (
    <section aria-labelledby="free-venues" className="flex flex-col gap-3">
      <div>
        <h2 id="free-venues" className="type-section-title">
          Còn giờ trống {day}, {formatDate(date)}
        </h2>
        {note && <p>{note}</p>}
      </div>
      {!result.data ? (
        <ServerErrorState message={result.error} />
      ) : result.data.total === 0 ? (
        <EmptyState
          action={
            <Link href="/venues" className={buttonVariants()}>
              Xem tất cả cơ sở
            </Link>
          }
        >
          Ngày này cũng chưa có giờ trống. Chọn ngày khác ở ô tìm phía trên.
        </EmptyState>
      ) : (
        <>
          <VenueGrid venues={result.data.items} date={date} />
          {result.data.total > result.data.items.length && (
            <Link
              href={venuesHref({ date })}
              className={buttonVariants({ variant: 'outline', className: 'self-start' })}
            >
              Xem cả {result.data.total} cơ sở còn giờ {day}
            </Link>
          )}
        </>
      )}
    </section>
  );
}
