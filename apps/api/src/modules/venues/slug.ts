import { RESERVED_VENUE_SLUGS } from '@courtbook/shared';
import { toPlainText } from './plain-text';

export function slugify(name: string): string {
  const slug = toPlainText(name)
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 80)
    .replace(/^-+|-+$/g, '');
  // A name made only of symbols leaves nothing
  return slug || 'co-so';
}

/** `base`, then `base-2`, `base-3`... skipping what is taken or would hide another route. */
export function freeSlug(base: string, taken: readonly string[]): string {
  const used = new Set([...RESERVED_VENUE_SLUGS, ...taken]);
  let slug = base;
  for (let suffix = 2; used.has(slug); suffix++) slug = `${base}-${suffix}`;
  return slug;
}
