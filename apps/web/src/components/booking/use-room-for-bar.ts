import { useEffect, useRef } from 'react';

/**
 * A bar that sticks to an edge of the screen lies over the page, and a browser leaves the keyboard
 * focus under it (WCAG 2.4.11). So the height of the bar, which changes with what it says, goes to
 * the content as a scroll margin (globals.css), and what gets the focus is brought out from under
 * it. Not a scroll padding of the page: with that one, focusing a button of the bar itself scrolled
 * the page to "reveal" it.
 */
export function useRoomForBar<T extends HTMLElement>(pinned: boolean, edge: 'top' | 'bottom') {
  const bar = useRef<T>(null);

  useEffect(() => {
    const element = bar.current;
    if (!element) return;
    const page = document.documentElement;
    const room = `--room-${edge}`;
    let frame = 0;
    // In the next frame: the browser does its own scrolling after it has told about the focus
    const uncover = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const focused = document.activeElement;
        // Keyboard focus only: a tap is on something that can be seen
        if (!focused?.matches('main :focus-visible') || focused.closest('[data-sticky-bar]'))
          return;
        focused.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      });
    };
    const observer = new ResizeObserver(() => {
      // Not sticking (a very low window): it covers nothing
      const covers = getComputedStyle(element).position === 'sticky';
      page.style.setProperty(room, `${covers ? element.offsetHeight : 0}px`);
      uncover();
    });
    observer.observe(element);
    document.addEventListener('focusin', uncover);
    return () => {
      observer.disconnect();
      document.removeEventListener('focusin', uncover);
      cancelAnimationFrame(frame);
      page.style.removeProperty(room);
    };
  }, [pinned, edge]);

  return bar;
}
