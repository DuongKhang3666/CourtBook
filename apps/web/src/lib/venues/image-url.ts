/**
 * Where a venue photo may come from: a file of this app under /images, or an http(s) address the
 * owner typed. Returns null for anything else.
 */
export function toImageUrl(value: string | null | undefined) {
  const url = value?.trim();
  if (!url) return null;
  if (url.startsWith('/images/') && !url.includes('..') && !/[?#\\]/.test(url)) return url;
  return /^https?:\/\/[^\s/]+/i.test(url) && URL.canParse(url) ? url : null;
}
