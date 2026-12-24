import {
  addDays,
  formatDate,
  formatDateFromToday,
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
