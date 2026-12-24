import { hourOf } from './vietnam-time';

/**
 * Random numbers that repeat: the same text always gives the same sequence, so running the seed
 * again gives the same data. `Math.random()` cannot do that. Not for passwords or tokens.
 */
export function createRandom(text: string) {
  // Turn the text into a 32-bit number (FNV-1a hash)
  let state = 0x811c9dc5;
  for (const character of text) {
    state = Math.imul(state ^ character.codePointAt(0)!, 0x01000193);
  }

  /** From 0 up to, but not including, 1. The algorithm is called mulberry32. */
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };

  const between = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));

  return {
    chance: (probability: number) => next() < probability,
    /** A whole number, both ends included. */
    between,
    pick: <T>(items: readonly T[]): T => items[between(0, items.length - 1)]!,
    /** A moment between the two, both in milliseconds. Prefers hours when people are awake. */
    time: (from: number, to: number): Date => {
      let time = new Date(from);
      for (let attempt = 0; attempt < 10; attempt++) {
        time = new Date(between(Math.ceil(from / 1000), Math.floor(to / 1000)) * 1000);
        if (hourOf(time) >= 6) break;
      }
      return time;
    },
  };
}

export type Random = ReturnType<typeof createRandom>;
