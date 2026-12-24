import {
  checkPrices,
  nextRow,
  overlapping,
  parsePrice,
  rowsOfRules,
  samePrices,
  stretchesOf,
  type PriceRow,
} from './price-editor';

const hours = { openMinute: 360, closeMinute: 1320 };
const row = (startMinute: number, endMinute: number, price = '80000', key = 'k'): PriceRow => ({
  key,
  dayType: 'WEEKDAY',
  startMinute,
  endMinute,
  price,
});

it.each([
  ['80000', 80_000],
  ['80.000', 80_000],
  [' 1.200.000 ', 1_200_000],
  ['', undefined],
  ['80.5', '80.5'],
  ['80,000', '80,000'],
  ['-5', '-5'],
])('reads the price "%s" as %s', (text, price) => {
  expect(parsePrice(text)).toBe(price);
});

it('cuts the day into priced hours, gaps and overlaps', () => {
  const rows = [row(420, 600), row(600, 720), row(900, 1020, '120.000'), row(960, 1080)];
  expect(stretchesOf(rows, hours)).toEqual([
    { startMinute: 360, endMinute: 420, kind: 'gap' },
    { startMinute: 420, endMinute: 720, kind: 'price', pricePerHour: 80_000 },
    { startMinute: 720, endMinute: 900, kind: 'gap' },
    { startMinute: 900, endMinute: 960, kind: 'price', pricePerHour: 120_000 },
    { startMinute: 960, endMinute: 1020, kind: 'overlap' },
    { startMinute: 1020, endMinute: 1080, kind: 'price', pricePerHour: 80_000 },
    { startMinute: 1080, endMinute: 1320, kind: 'gap' },
  ]);
});

it('counts a row without a price as a gap and ignores what is outside the opening hours', () => {
  expect(stretchesOf([row(0, 1440, '')], hours)).toEqual([
    { startMinute: 360, endMinute: 1320, kind: 'gap' },
  ]);
  expect(stretchesOf([row(0, 1440)], hours)).toEqual([
    { startMinute: 360, endMinute: 1320, kind: 'price', pricePerHour: 80_000 },
  ]);
});

it('finds rows that overlap, but not rows that only touch', () => {
  expect([...overlapping([row(360, 600), row(600, 720)])]).toEqual([]);
  expect([...overlapping([row(360, 600), row(720, 780), row(570, 720)])]).toEqual([0, 2]);
});

it('checks as the API does and says which row is wrong', () => {
  expect(checkPrices([row(360, 600, '80.000')]).body).toEqual({
    rules: [{ dayType: 'WEEKDAY', startMinute: 360, endMinute: 600, pricePerHour: 80_000 }],
  });
  const { errors } = checkPrices([
    row(360, 600, '0'),
    row(600, 660, ''),
    row(720, 780, '8,5'),
    row(900, 840),
  ]);
  expect(errors!.rows).toEqual({
    0: { pricePerHour: 'Giá phải lớn hơn 0.' },
    1: { pricePerHour: 'Vui lòng nhập giá.' },
    2: { pricePerHour: 'Giá phải là số nguyên.' },
    3: { endMinute: 'Giờ kết thúc phải sau giờ bắt đầu.' },
  });
  expect(checkPrices([row(360, 600), row(540, 660)]).errors!.list).toContain('chồng giờ');
});

it('compares price lists by what would be saved', () => {
  const rules = [{ dayType: 'WEEKDAY', startMinute: 360, endMinute: 600, pricePerHour: 80_000 }];
  const saved = rowsOfRules(rules as Parameters<typeof rowsOfRules>[0]);
  expect(samePrices(saved, [row(360, 600, '80.000', 'other')])).toBe(true);
  expect(samePrices(saved, [row(360, 600, '90000')])).toBe(false);
  expect(samePrices(saved, [])).toBe(false);
});

it('offers the first hours without a price for a new row', () => {
  expect(nextRow([row(360, 600)], hours, 'WEEKDAY', 'n')).toMatchObject({
    startMinute: 600,
    endMinute: 1320,
    price: '',
  });
});
