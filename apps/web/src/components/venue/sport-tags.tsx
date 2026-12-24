import type { Sport } from '@courtbook/shared';
import { SPORT_BACKGROUNDS, SPORT_LABELS } from '@/lib/venues/sports';

/** Each sport with a square of its court color. The name says it too, not only the color. */
export function SportTags({ sports }: { sports: Sport[] }) {
  return (
    <ul className="type-caption flex flex-wrap gap-x-3 gap-y-1">
      {sports.map((sport) => (
        <li key={sport} className="flex items-center gap-1.5">
          <span aria-hidden="true" className={`size-3 ${SPORT_BACKGROUNDS[sport]}`} />
          {SPORT_LABELS[sport]}
        </li>
      ))}
    </ul>
  );
}
