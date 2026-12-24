import { useEffect, useState } from 'react';

/**
 * The time on the device, renewed every `interval` milliseconds. Only for measuring how much time
 * passed since an answer arrived: the date of the device itself cannot be trusted.
 */
export function useNow(interval: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, interval);
    // Timers are slowed down in background tabs: catch up at once when the tab is shown again
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [interval]);
  return now;
}
