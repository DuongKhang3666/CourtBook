/** The `searchParams` of a Next.js page. Anyone can type anything there. */
export type SearchParams = Record<string, string | string[] | undefined>;

/** `?sport=A&sport=B` gives an array: only the first value counts. */
export const firstValue = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;
