import { ChevronLeft } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { EmptyState } from '@/components/empty-state';
import { ServerErrorState } from '@/components/server-error-state';
import { buttonVariants } from '@/components/ui/button';
import { CourtPicker } from '@/components/venue/court-picker';
import { DateStrip } from '@/components/venue/date-strip';
import { SelectionPanel } from '@/components/venue/selection-panel';
import { SportTags } from '@/components/venue/sport-tags';
import { VenueImage } from '@/components/venue/venue-image';
import { VenueInfo } from '@/components/venue/venue-info';
import { bookableDates } from '@/lib/booking/dates';
import { URL_PROBLEMS } from '@/lib/booking/messages';
import { parseBookingSelection, venueHref } from '@/lib/booking/params';
import { formatMinute, todayInVietnam } from '@/lib/format';
import type { SearchParams } from '@/lib/search-params';
import { getVenue, load } from '@/lib/venues/server-api';

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<SearchParams>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { data: venue } = await load(getVenue((await params).slug));
  // Missing or not loaded: search engines must not keep such a page
  if (!venue) {
    const title = venue === null ? 'Không tìm thấy cơ sở' : 'Cơ sở';
    return { title, robots: { index: false } };
  }

  const hours = `${formatMinute(venue.openMinute)}–${formatMinute(venue.closeMinute)}`;
  return {
    title: `${venue.name}, ${venue.district}`,
    description: `Sân tại ${venue.address}, ${venue.district}, ${venue.city}. Mở cửa ${hours}.`,
  };
}

export default async function VenuePage({ params, searchParams }: Props) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const result = await load(getVenue(slug));

  if (result.error !== undefined) {
    return (
      <div className="flex flex-col items-start gap-4">
        <BackToList />
        <h1 className="type-page-title">Chưa tải được cơ sở này</h1>
        <ServerErrorState message={result.error} />
      </div>
    );
  }
  const venue = result.data;
  if (!venue) notFound();

  const today = todayInVietnam();
  const { selection, problem } = parseBookingSelection(query, today, venue);
  const [cover, ...photos] = venue.imageUrls;
  const sports = [...new Set(venue.courts.map((court) => court.sport))].sort();

  return (
    <div className="flex flex-col gap-6 md:gap-8">
      <div className="flex flex-col gap-2">
        <BackToList />
        <h1 className="type-page-title wrap-anywhere">{venue.name}</h1>
        <SportTags sports={sports} />
      </div>

      {/* The photo stays small on wide screens, so that the dates are close to the top */}
      <div className="grid gap-4 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] md:items-start md:gap-6 lg:grid-cols-[26rem_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-2">
          <VenueImage
            src={cover}
            alt={cover ? `Ảnh của ${venue.name}` : 'Cơ sở chưa có ảnh'}
            eager
            sizes="(min-width: 1024px) 416px, (min-width: 768px) 45vw, 100vw"
            className="rounded-lg"
          />
          {photos.length > 0 && (
            <ul className="grid grid-cols-4 gap-2">
              {photos.map((src, index) => (
                <li key={`${index}-${src}`}>
                  <VenueImage
                    src={src}
                    alt={`Ảnh ${index + 2} của ${venue.name}`}
                    sizes="(min-width: 1024px) 100px, 25vw"
                    className="rounded-md"
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
        <VenueInfo venue={venue} />
      </div>

      <section aria-labelledby="booking" className="flex flex-col gap-4">
        <h2 id="booking" className="type-section-title">
          Chọn ngày và sân
        </h2>
        {venue.courts.length === 0 ? (
          <EmptyState
            action={
              <Link href="/venues" className={buttonVariants()}>
                Xem cơ sở khác
              </Link>
            }
          >
            Cơ sở này hiện chưa mở sân nào để đặt.
          </EmptyState>
        ) : (
          <>
            {problem && <p role="status">{URL_PROBLEMS[problem]}</p>}
            <DateStrip
              today={today}
              selected={selection.date}
              days={bookableDates(today).map((date) => ({
                date,
                // Another day keeps the court. Its times may be taken there, so they are dropped
                href: venueHref(slug, { date, courtId: selection.courtId }),
              }))}
            />
            <CourtPicker
              courts={venue.courts}
              selected={selection.courtId}
              hrefFor={(courtId) => venueHref(slug, { date: selection.date, courtId })}
            />
            <SelectionPanel venue={venue} selection={selection} today={today} />
          </>
        )}
      </section>

      {venue.description && (
        <section aria-labelledby="about" className="flex flex-col gap-2">
          <h2 id="about" className="type-section-title">
            Giới thiệu
          </h2>
          <p className="max-w-prose wrap-anywhere whitespace-pre-line">{venue.description}</p>
        </section>
      )}
    </div>
  );
}

function BackToList() {
  return (
    <Link
      href="/venues"
      className="type-caption -mt-3 -ml-1 inline-flex min-h-11 items-center gap-1 self-start font-medium text-primary hover:underline"
    >
      <ChevronLeft aria-hidden="true" className="size-4" strokeWidth={1.75} />
      Tất cả cơ sở
    </Link>
  );
}
