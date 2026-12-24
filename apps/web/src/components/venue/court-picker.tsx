import { sportSchema, type Court } from '@courtbook/shared';
import { Check } from 'lucide-react';
import Link from 'next/link';
import { SPORT_BACKGROUNDS, SPORT_LABELS } from '@/lib/venues/sports';

/** The courts of a venue, grouped by sport, drawn in the color of their floor. */
export function CourtPicker({
  courts,
  selected,
  hrefFor,
}: {
  courts: Court[];
  selected: string | undefined;
  hrefFor: (courtId: string) => string;
}) {
  const groups = sportSchema.options
    .map((sport) => ({ sport, courts: courts.filter((court) => court.sport === sport) }))
    .filter((group) => group.courts.length > 0);

  return (
    <div className="flex flex-col gap-3">
      {groups.map(({ sport, courts }) => (
        <div key={sport}>
          <h3 id={`courts-${sport}`} className="mb-1 font-medium">
            Sân {SPORT_LABELS[sport].toLowerCase()}
          </h3>
          <ul aria-labelledby={`courts-${sport}`} className="flex flex-wrap gap-0.5">
            {courts.map((court) => (
              <li key={court.id} className="max-w-full min-w-24">
                <Link
                  href={hrefFor(court.id)}
                  replace
                  scroll={false}
                  prefetch={false}
                  aria-current={court.id === selected ? 'true' : undefined}
                  // Square corners, like the lines of a court. `ball` is only for what is selected
                  className={`flex min-h-12 items-center justify-center gap-1.5 border-2 px-4 py-2 text-center font-medium wrap-anywhere hover:underline focus-visible:relative ${
                    court.id === selected
                      ? 'border-ink bg-ball text-ink'
                      : `border-transparent text-line ${SPORT_BACKGROUNDS[sport]}`
                  }`}
                >
                  {court.id === selected && (
                    <Check aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
                  )}
                  {court.name}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
