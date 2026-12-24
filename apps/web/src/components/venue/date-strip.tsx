'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { dayAndMonth, weekdayName } from '@/lib/format';

/** A row of days to pick from. Each day is a link, so the chosen date is in the URL. */
export function DateStrip({
  days,
  selected,
  today,
  onPick,
}: {
  days: { date: string; href: string }[];
  selected: string;
  today: string;
  /** Changes the day in the browser, without asking the server for the page again */
  onPick: (date: string) => void;
}) {
  const list = useRef<HTMLUListElement>(null);

  // On a narrow screen the chosen day may be outside the strip. Scrolls the strip, not the page.
  useEffect(() => {
    const strip = list.current;
    const chosen = strip?.querySelector<HTMLElement>('[aria-current]');
    if (strip && chosen) {
      strip.scrollLeft = chosen.offsetLeft - (strip.clientWidth - chosen.offsetWidth) / 2;
    }
  }, [selected]);

  return (
    <nav aria-label="Chọn ngày">
      {/* The padding leaves room for the focus ring, which `overflow` would cut off */}
      <ul ref={list} className="relative -mx-1 flex gap-1 overflow-x-auto p-1">
        {days.map(({ date, href }) => (
          <li key={date} className="shrink-0">
            <Link
              href={href}
              // Picking a day is not a new page: Back still leads to where the visitor came from
              replace
              scroll={false}
              prefetch={false}
              aria-current={date === selected ? 'date' : undefined}
              onClick={(event) => {
                // Ctrl, Shift or the middle button still open the link as usual
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                event.preventDefault();
                onPick(date);
              }}
              className="type-numeric flex h-14 w-16 flex-col items-center justify-center rounded-lg border-2 border-court-cover bg-card aria-[current]:border-ink aria-[current]:bg-ball"
            >
              <span>{date === today ? 'Nay' : weekdayName(date)}</span>
              <span className="text-base">{dayAndMonth(date)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
