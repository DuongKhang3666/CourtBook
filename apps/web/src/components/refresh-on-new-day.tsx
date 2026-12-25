'use client';

// A page left open past midnight still calls yesterday "today": the server drew it. When the tab
// is looked at again on another day, the server draws it anew. Typed text stays.
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { todayInVietnam } from '@/lib/format';

export function RefreshOnNewDay() {
  const router = useRouter();

  useEffect(() => {
    // Compared with the day of the same clock, so a device with a wrong date does no harm
    let day = todayInVietnam();
    function check() {
      const now = todayInVietnam();
      if (document.visibilityState !== 'visible' || now === day) return;
      day = now;
      router.refresh();
    }
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [router]);

  return null;
}
