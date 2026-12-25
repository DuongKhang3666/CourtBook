import type { VenueCard as Venue } from '@courtbook/shared';
import Link from 'next/link';
import { venueHref } from '@/lib/booking/params';
import { formatDate, formatMinute, formatMoney } from '@/lib/format';
import { SPORT_BACKGROUNDS, SPORT_LABELS } from '@/lib/venues/sports';
import { SportTags } from './sport-tags';
import { VenueImage } from './venue-image';

/**
 * Photo, name, area, sports, lowest price and the nearest free start times (spec 12.4).
 * On a phone the photo is a thumbnail, so that several venues and their times fit on one screen.
 */
export function VenueCard({
  venue,
  date,
  eagerImage = false,
}: {
  venue: Venue;
  /** The searched date. The free times belong to it */
  date?: string;
  eagerImage?: boolean;
}) {
  // Court colors tell the sports apart. Where a venue has both, the cell also says it in words
  const twoSports = venue.sports.length > 1;

  return (
    // `relative`: the link on the name is stretched over the whole card
    <article className="relative flex h-full flex-col rounded-lg border border-court-cover bg-card">
      <div className="flex items-start gap-3 p-3 sm:flex-col sm:items-stretch sm:gap-0 sm:p-0">
        <VenueImage
          src={venue.coverImageUrl}
          alt=""
          eager={eagerImage}
          sizes="(min-width: 1024px) 390px, (min-width: 640px) 50vw, 112px"
          className="w-24 shrink-0 rounded-md min-[26rem]:w-28 sm:w-full sm:rounded-b-none"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1 sm:p-3">
          <h3 className="text-lg leading-6 font-semibold wrap-anywhere">
            {/* No prefetch on a card: each link is another URL, so a list of 12 venues would ask
                the server about 60 times before the visitor has chosen anything */}
            <Link
              href={venueHref(venue.slug, { date })}
              prefetch={false}
              className="after:absolute after:inset-0 hover:underline"
            >
              {venue.name}
            </Link>
          </h3>
          <p className="type-caption wrap-anywhere text-muted-foreground">
            {venue.district}, {venue.city}
          </p>
          <SportTags sports={venue.sports} />
          <p className="tabular-nums">
            {venue.priceFrom === null ? (
              <span className="text-muted-foreground">Chưa có giá</span>
            ) : (
              <>
                Từ <strong className="font-semibold">{formatMoney(venue.priceFrom)}</strong>/giờ
              </>
            )}
          </p>
        </div>
      </div>
      {date && venue.nextSlots.length > 0 && (
        <div className="mt-auto px-3 pb-3">
          <p className="type-caption mb-1 text-muted-foreground">Giờ bắt đầu còn trống</p>
          {/* Drawn like a row of the court: colored cells with white lines between them */}
          <ul className="grid grid-cols-3 gap-0.5">
            {venue.nextSlots.map((slot) => (
              <li key={`${slot.courtId}-${slot.startMinute}`}>
                <Link
                  href={venueHref(venue.slug, {
                    date,
                    courtId: slot.courtId,
                    startMinute: slot.startMinute,
                  })}
                  prefetch={false}
                  aria-label={[
                    formatMinute(slot.startMinute),
                    twoSports && SPORT_LABELS[slot.sport],
                    formatDate(date),
                    venue.name,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                  // `relative` lifts it above the stretched link of the card
                  className={`text-line relative flex h-full min-h-11 flex-col items-center justify-center hover:underline focus-visible:z-10 ${SPORT_BACKGROUNDS[slot.sport]}`}
                >
                  <span className="type-numeric">{formatMinute(slot.startMinute)}</span>
                  {/* The space keeps the two words apart for tools that read what is shown */}{' '}
                  {twoSports && <span className="type-caption">{SPORT_LABELS[slot.sport]}</span>}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}
