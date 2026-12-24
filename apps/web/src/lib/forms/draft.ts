// What is half typed survives leaving the page by any way, also "Back", which a page cannot stop.
// Kept in the tab only. Storage can be blocked: then only the warnings before leaving remain.
import { useEffect, useRef, useState } from 'react';

const storageKey = (key: string) => `courtbook:draft:${key}`;

export function readDraft<T>(key: string): T | null {
  try {
    return JSON.parse(sessionStorage.getItem(storageKey(key)) ?? 'null') as T | null;
  } catch {
    return null;
  }
}

export function writeDraft(key: string, value: unknown) {
  try {
    sessionStorage.setItem(storageKey(key), JSON.stringify(value));
  } catch {
    // Nothing to do
  }
}

export function clearDraft(key: string) {
  try {
    sessionStorage.removeItem(storageKey(key));
  } catch {
    // Nothing to do
  }
}

/**
 * Saves `value` while it differs from what is saved on the server. `initial` is what was left
 * behind last time, to start the form with.
 *
 * Storage is read during the first drawing, so only for forms that are never drawn on the server:
 * here that is everything behind RequireAuth.
 */
export function useDraft<T>(key: string, value: T, dirty: boolean) {
  const [initial] = useState(() => readDraft<T>(key));
  const [discarded, setDiscarded] = useState(false);
  // After discarding, the form may still hold the text for a moment: do not save it again
  const blocked = useRef(false);

  useEffect(() => {
    if (!dirty) {
      blocked.current = false;
      clearDraft(key);
    } else if (!blocked.current) {
      writeDraft(key, value);
    }
  });

  return {
    initial,
    /** The form shows what was typed last time: say so */
    restored: initial !== null && !discarded && dirty,
    discard: () => {
      blocked.current = true;
      clearDraft(key);
      setDiscarded(true);
    },
  };
}
