// The courts of a venue as the admin checks them: switched on or off, and what they cost
import { dayTypeSchema, type AdminVenue, type DayType } from '@courtbook/shared';
import { PriceTimeline } from '@/components/owner/price-timeline';
import { rowsOfRules, stretchesOf } from '@/lib/owner/price-editor';
import { SPORT_LABELS } from '@/lib/venues/sports';

const DAY_LABELS: Record<DayType, string> = { WEEKDAY: 'Ngày thường', WEEKEND: 'Cuối tuần' };

export function ReviewCourts({ venue }: { venue: AdminVenue }) {
  return (
    <section aria-labelledby="review-courts" className="flex flex-col gap-3">
      <h2 id="review-courts" className="type-section-title">
        Sân và bảng giá
      </h2>
      {venue.courts.length === 0 && (
        <p className="font-medium text-warning">Cơ sở chưa có sân nào, khách chưa đặt được gì.</p>
      )}
      {venue.courts.map((court) => {
        const rows = rowsOfRules(court.priceRules);
        return (
          <article
            key={court.id}
            aria-label={court.name}
            className="flex flex-col gap-2 rounded-lg border border-court-cover bg-card p-4"
          >
            <h3 className="font-semibold wrap-anywhere">
              {court.name}, {SPORT_LABELS[court.sport]}
              {!court.isActive && ' (đã tắt)'}
            </h3>
            {!court.isActive && (
              <p className="type-caption text-muted-foreground">
                Khách không thấy và không đặt được sân này.
              </p>
            )}
            {court.isActive && rows.length === 0 && (
              <p className="font-medium text-warning">Chưa có giá, khách không đặt được sân này.</p>
            )}
            {rows.length > 0 &&
              dayTypeSchema.options.map((dayType) => (
                <div key={dayType} className="flex flex-col gap-1">
                  <h4 className="type-caption font-medium">{DAY_LABELS[dayType]}</h4>
                  <PriceTimeline
                    stretches={stretchesOf(
                      rows.filter((row) => row.dayType === dayType),
                      venue,
                    )}
                  />
                </div>
              ))}
          </article>
        );
      })}
    </section>
  );
}

/** Switched on but without a price: worth a word before approving. */
export const unpricedCourts = (venue: AdminVenue) =>
  venue.courts.filter((court) => court.isActive && court.priceRules.length === 0);
