import { useEffect, useRef } from 'react';

/**
 * A bar that sticks to the bottom lies over the page. The browser counts what is under it as
 * visible and leaves the keyboard focus there (WCAG 2.4.11), unless the page is told how much of
 * its bottom is taken. The bar grows and shrinks with what it says, so it is measured.
 */
export function useRoomUnderBar<T extends HTMLElement>(pinned: boolean) {
  const bar = useRef<T>(null);

  useEffect(() => {
    const element = bar.current;
    if (!element) return;
    const page = document.documentElement;
    const observer = new ResizeObserver(() => {
      // Not sticking (a very low window): it covers nothing
      const covers = getComputedStyle(element).position === 'sticky';
      page.style.scrollPaddingBottom = covers ? `${element.offsetHeight}px` : '';
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      page.style.scrollPaddingBottom = '';
    };
  }, [pinned]);

  return bar;
}
