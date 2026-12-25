'use client';

// One court at a time, on screens too narrow for all of them (spec 12.3).
import { Tabs } from '@base-ui/react/tabs';
import type { Sport } from '@courtbook/shared';
import { SPORT_BACKGROUNDS } from '@/lib/venues/sports';

export function CourtTabs({
  courts,
  activeId,
  onChange,
  children,
}: {
  courts: { id: string; name: string; sport: Sport; note?: React.ReactNode }[];
  activeId: string;
  onChange: (courtId: string) => void;
  /** What is shown for the active court */
  children: React.ReactNode;
}) {
  return (
    <Tabs.Root value={activeId} onValueChange={onChange} className="flex flex-col gap-3">
      <Tabs.List aria-label="Chọn sân" className="flex flex-wrap gap-1">
        {courts.map((court) => (
          <Tabs.Tab
            key={court.id}
            value={court.id}
            className="flex min-h-11 max-w-full min-w-20 items-center justify-center gap-1.5 rounded-lg border-2 border-court-cover bg-card px-3 py-1 font-medium wrap-anywhere data-active:border-ink data-active:bg-ball"
          >
            <span
              aria-hidden="true"
              className={`size-3 shrink-0 ${SPORT_BACKGROUNDS[court.sport]}`}
            />
            {court.name}
            {court.note}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      {/* Not a Tab stop of its own: the grid inside is, and Tab should go straight to it */}
      <Tabs.Panel value={activeId} tabIndex={-1} className="flex flex-col gap-2">
        {children}
      </Tabs.Panel>
    </Tabs.Root>
  );
}
