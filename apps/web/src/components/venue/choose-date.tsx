'use client';

// The home page shows tomorrow once nothing is free today, and the API may take a minute to say
// so. The date box is there from the start: it is only moved when the visitor has not touched it.
import { useEffect } from 'react';

export function ChooseDate({ today, date }: { today: string; date: string }) {
  useEffect(() => {
    const box = document.getElementById('search-date') as HTMLSelectElement | null;
    // The value too: a choice made before the page listened left no mark
    if (box && !box.dataset.touched && box.value === today) box.value = date;
  }, [today, date]);
  return null;
}
