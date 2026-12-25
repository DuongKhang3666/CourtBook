import {
  addDays,
  dayTitle,
  formatDate,
  formatDateFromToday,
  formatDeadline,
  formatDuration,
  formatShortMoney,
  formatTimeRange,
  formatMinute,
  formatMoney,
  todayInVietnam,
} from './format';

it('writes money and times as in spec 12.7', () => {
  expect(formatMoney(180000)).toBe('180.000đ');
  expect(formatMoney(2_000_000_000)).toBe('2.000.000.000đ');
  expect(formatMinute(0)).toBe('00:00');
  expect(formatMinute(1110)).toBe('18:30');
  expect(formatMinute(1440)).toBe('24:00');
});

// The server of the web app runs in UTC: from 00:00 to 07:00 in Vietnam it is still yesterday there
it('takes "today" from Vietnam, not from the machine', () => {
  expect(todayInVietnam(new Date('2026-12-23T16:59:59Z'))).toBe('2026-12-23');
  expect(todayInVietnam(new Date('2026-12-23T17:00:00Z'))).toBe('2026-12-24');
});

it('counts days across months and years', () => {
  expect(addDays('2026-12-24', 13)).toBe('2027-01-06');
  expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
});

it('names dates with their weekday', () => {
  expect(formatDate('2026-12-24')).toBe('T5\u00a024/12');
  expect(formatDate('2026-12-27')).toBe('CN\u00a027/12');
  expect(formatDateFromToday('2026-12-24', '2026-12-24')).toBe('hôm nay, T5\u00a024/12');
  expect(formatDateFromToday('2026-12-25', '2026-12-24')).toBe('ngày mai, T6\u00a025/12');
  expect(formatDateFromToday('2026-12-26', '2026-12-24')).toBe('T7\u00a026/12');
});

it('shortens prices for a grid cell without rounding everyday amounts', () => {
  expect([0, 500, 60_000, 62_500, 120_000, 1_250_000, 250_000_000].map(formatShortMoney)).toEqual([
    '0đ',
    '500đ',
    '60k',
    '62,5k',
    '120k',
    '1,25tr',
    '250tr',
  ]);
  expect(formatDuration(60)).toBe('1 giờ');
  expect(formatDuration(90)).toBe('1,5 giờ');
});

it('shows timestamps in Vietnam time, whatever the zone of the machine', () => {
  // 16:00 to 17:00 UTC is 23:00 to midnight in Vietnam
  expect(formatTimeRange('2026-12-24T16:00:00Z', '2026-12-24T17:00:00Z')).toBe('23:00–24:00');
  expect(formatDeadline('2026-12-23T11:00:00.000Z')).toBe('18:00 T4\u00a023/12');
  expect(formatDeadline('2026-12-24T17:30:00+00:00')).toBe('00:30 T6\u00a025/12');
});

it.each([
  ['2026-12-24', 'Hôm nay, T5\u00a024/12'],
  ['2026-12-25', 'Ngày mai, T6\u00a025/12'],
  ['2026-12-26', 'T7\u00a026/12'],
])('names the day of %s as a label of its own, without the word "day" twice', (date, title) => {
  expect(dayTitle(date, '2026-12-24')).toBe(title);
});
