// The price list of one court while it is edited: rows with the price as typed
import {
  replacePriceRulesRequestSchema,
  type DayType,
  type PriceRule,
  type ReplacePriceRulesRequest,
} from '@courtbook/shared';

export type PriceRow = {
  /** Only for React: rows move when one is removed */
  key: string;
  dayType: DayType;
  startMinute: number;
  endMinute: number;
  /** VND per hour, as typed */
  price: string;
};

type Hours = { openMinute: number; closeMinute: number };

export const rowsOfRules = (rules: PriceRule[]): PriceRow[] =>
  [...rules]
    .sort((a, b) => a.dayType.localeCompare(b.dayType) || a.startMinute - b.startMinute)
    .map((rule) => ({
      key: `${rule.dayType}-${rule.startMinute}`,
      dayType: rule.dayType,
      startMinute: rule.startMinute,
      endMinute: rule.endMinute,
      price: String(rule.pricePerHour),
    }));

/**
 * "80000" and "80.000" are 80000. Anything else that is not empty stays text, so that the schema
 * says it is not a whole number: "80.5" must not quietly become 805.
 */
export function parsePrice(text: string): number | string | undefined {
  const value = text.replace(/\s/g, '');
  if (value === '') return undefined;
  return /^(\d+|\d{1,3}(\.\d{3})+)$/.test(value) ? Number(value.replaceAll('.', '')) : value;
}

const toRule = ({ dayType, startMinute, endMinute, price }: PriceRow) => ({
  dayType,
  startMinute,
  endMinute,
  pricePerHour: parsePrice(price),
});

/** Whether two lists would save the same rules, however they are ordered or written. */
export function samePrices(a: PriceRow[], b: PriceRow[]) {
  const text = (rows: PriceRow[]) =>
    rows
      .map((row) => JSON.stringify(toRule(row)))
      .sort()
      .join();
  return text(a) === text(b);
}

export type RowField = 'startMinute' | 'endMinute' | 'pricePerHour';

export type PriceErrors = {
  /** By the position of the row in the list that was checked */
  rows: Record<number, Partial<Record<RowField, string>>>;
  /** About the list as a whole, such as an overlap */
  list: string | null;
};

/** `path` of the API and of Zod: "rules.3.pricePerHour", or "rules" */
export function priceErrorsOf(issues: { path: string; message: string }[]): PriceErrors {
  const errors: PriceErrors = { rows: {}, list: null };
  for (const { path, message } of issues) {
    const [, index, field] = path.split('.');
    if (index === undefined) errors.list = message;
    else (errors.rows[Number(index)] ??= {})[field as RowField] ??= message;
  }
  return errors;
}

/** The body to send, or what is wrong. The check is the one of the API. */
export function checkPrices(
  rows: PriceRow[],
): { body: ReplacePriceRulesRequest; errors?: never } | { errors: PriceErrors; body?: never } {
  const result = replacePriceRulesRequestSchema.safeParse({ rules: rows.map(toRule) });
  if (result.success) return { body: result.data };
  const issues = result.error.issues.map(({ path, message }) => ({
    path: path.join('.'),
    message,
  }));
  return { errors: priceErrorsOf(issues) };
}

/** Positions (among the rows of one day type) that share some time with another row. */
export function overlapping(rows: PriceRow[]) {
  const found = new Set<number>();
  rows.forEach((a, i) =>
    rows.forEach((b, j) => {
      const both = a.startMinute < a.endMinute && b.startMinute < b.endMinute;
      if (i !== j && both && a.startMinute < b.endMinute && b.startMinute < a.endMinute) {
        found.add(i);
      }
    }),
  );
  return found;
}

export type Stretch = { startMinute: number; endMinute: number } & (
  | { kind: 'price'; pricePerHour: number }
  /** No rule, or a rule whose price is not typed yet: cannot be booked */
  | { kind: 'gap' }
  | { kind: 'overlap' }
);

/** The opening hours of one day type, cut into what has one price, none, or two. */
export function stretchesOf(rows: PriceRow[], { openMinute, closeMinute }: Hours): Stretch[] {
  const inside = (minute: number) => Math.min(Math.max(minute, openMinute), closeMinute);
  const cuts = [
    ...new Set([
      openMinute,
      closeMinute,
      ...rows.flatMap((row) => [inside(row.startMinute), inside(row.endMinute)]),
    ]),
  ].sort((a, b) => a - b);

  const stretches: Stretch[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [startMinute, endMinute] = [cuts[i]!, cuts[i + 1]!];
    const covering = rows.filter(
      (row) => row.startMinute <= startMinute && row.endMinute >= endMinute,
    );
    const price = covering.length === 1 ? parsePrice(covering[0]!.price) : undefined;
    const next: Stretch =
      covering.length > 1
        ? { startMinute, endMinute, kind: 'overlap' }
        : typeof price === 'number'
          ? { startMinute, endMinute, kind: 'price', pricePerHour: price }
          : { startMinute, endMinute, kind: 'gap' };
    // Two rules that touch and cost the same read as one stretch
    const last = stretches.at(-1);
    const same =
      last?.kind === next.kind &&
      (next.kind !== 'price' || (last.kind === 'price' && last.pricePerHour === next.pricePerHour));
    if (last && same) last.endMinute = endMinute;
    else stretches.push(next);
  }
  return stretches;
}

/** A new row for the first hours without a price, or for the whole day when all have one. */
export function nextRow(rows: PriceRow[], hours: Hours, dayType: DayType, key: string): PriceRow {
  const gap = stretchesOf(rows, hours).find((stretch) => stretch.kind === 'gap');
  return {
    key,
    dayType,
    startMinute: gap?.startMinute ?? hours.openMinute,
    endMinute: gap?.endMinute ?? hours.closeMinute,
    price: '',
  };
}
