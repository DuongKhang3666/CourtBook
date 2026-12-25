'use client';

// One court at a time, on screens too narrow for all of them (spec 12.3).
import { Tabs } from '@base-ui/react/tabs';
import type { Sport } from '@courtbook/shared';
import { useLayoutEffect, useRef } from 'react';
import { SPORT_BACKGROUNDS } from '@/lib/venues/sports';
import { useRoomForBar } from './use-room-for-bar';

export function CourtTabs({
  courts,
  activeId,
  onChange,
  caption,
  children,
}: {
  courts: { id: string; name: string; sport: Sport; note?: React.ReactNode }[];
  activeId: string;
  onChange: (courtId: string) => void;
  /** A line that stays at hand with the tabs */
  caption?: string;
  /** What is shown for the active court */
  children: React.ReactNode;
}) {
  const sticky = useRoomForBar<HTMLDivElement>(true, 'top');
  const list = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  /** Where the grid was on screen before another court was chosen */
  const anchor = useRef<number | null>(null);
  const gridTop = () => body.current?.querySelector('[role="grid"]')?.getBoundingClientRect().top;

  function change(courtId: string) {
    // Only while the tabs are stuck does a court with more above its grid move the hours
    const stuck = sticky.current!.getBoundingClientRect().top <= 0;
    anchor.current = stuck ? (gridTop() ?? null) : null;
    onChange(courtId);
  }

  useLayoutEffect(() => {
    const top = gridTop();
    if (anchor.current !== null && top !== undefined) window.scrollBy(0, top - anchor.current);
    anchor.current = null;

    // The chosen tab of a long row may be out of sight. Not scrollIntoView: that moves the page too
    const row = list.current!;
    const tab = row.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!tab) return;
    const end = tab.offsetLeft + tab.offsetWidth;
    if (tab.offsetLeft < row.scrollLeft) row.scrollLeft = tab.offsetLeft;
    else if (end > row.scrollLeft + row.clientWidth) row.scrollLeft = end - row.clientWidth;
  }, [activeId]);

  return (
    <Tabs.Root value={activeId} onValueChange={change} className="flex flex-col gap-3">
      {/* Stays on top while the hours are read, so that another court is one tap away. Not on a
          very low window, where it would cover much of the grid */}
      <div
        ref={sticky}
        data-sticky-bar=""
        // Above the sticky hour labels of the grid
        className="sticky top-0 z-40 -mx-4 flex flex-col gap-1 bg-background px-4 py-1 [@media(max-height:32rem)]:static"
      >
        {/* One row, however many courts: two rows would cover too much of a phone. The padding
            keeps the focus ring inside the scroll box */}
        <Tabs.List
          ref={list}
          aria-label="Chọn sân"
          className="relative -mx-1 flex gap-1 overflow-x-auto p-1"
        >
          {courts.map((court) => (
            <Tabs.Tab
              key={court.id}
              value={court.id}
              className="flex min-h-11 min-w-20 shrink-0 items-center justify-center gap-1.5 rounded-lg border-2 border-court-cover bg-card px-3 py-1 font-medium whitespace-nowrap data-active:border-ink data-active:bg-ball"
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
        {caption && <p className="type-caption">{caption}</p>}
      </div>
      {/* Not a Tab stop of its own: the grid inside is, and Tab should go straight to it */}
      <Tabs.Panel ref={body} value={activeId} tabIndex={-1} className="flex flex-col gap-2">
        {children}
      </Tabs.Panel>
    </Tabs.Root>
  );
}
