import {
  axisTop,
  checkReportFilter,
  compareAmounts,
  compareRates,
  formatFullDate,
  formatRate,
  reportFilterOf,
  reportHref,
} from './report';

const TODAY = '2026-12-25';
const filterOf = (query: string) => reportFilterOf(new URLSearchParams(query), TODAY);

it('shows the last 30 days of all venues by default, with a short address', () => {
  expect(filterOf('')).toEqual({ venueId: '', from: '2026-11-26', to: TODAY });
  expect(reportHref(filterOf(''), TODAY)).toBe('/owner/reports');
  expect(reportHref(filterOf('from=2026-12-01&to=2026-12-02&venue=abc'), TODAY)).toBe(
    '/owner/reports?venue=abc&from=2026-12-01&to=2026-12-02',
  );
});

it.each([
  ['', {}],
  ['from=2026-12-02&to=2026-12-01', { to: 'Ngày kết thúc không được trước ngày bắt đầu.' }],
  ['from=2025-12-25&to=2026-12-26', { to: 'Chỉ xem được tối đa 366 ngày mỗi lần.' }],
  ['from=&to=2026-12-01', { from: 'Vui lòng chọn ngày.' }],
  ['from=abc', { from: 'Ngày không hợp lệ.' }],
])('checks "%s" as the API does', (query, errors) => {
  expect(checkReportFilter(filterOf(query)).errors ?? {}).toEqual(errors);
});

it('asks for one venue only when one is chosen', () => {
  expect(checkReportFilter(filterOf('')).query).toEqual({ from: '2026-11-26', to: TODAY });
  expect(checkReportFilter(filterOf('venue=abc')).errors).toHaveProperty('venueId');
});

it.each([
  [150, 100, 'Tăng 50% so với kỳ trước'],
  [87, 100, 'Giảm 13% so với kỳ trước'],
  [100, 100, 'Bằng kỳ trước'],
  [0, 0, 'Bằng kỳ trước'],
  [5, 0, 'Kỳ trước là 0, không tính được phần trăm'],
  [1_000_001, 1_000_000, 'Gần bằng kỳ trước'],
])('compares %i with %i', (current, previous, text) => {
  expect(compareAmounts(current, previous)).toBe(text);
});

it('compares rates by points and says when there is nothing to compare with', () => {
  expect(compareRates(0.5, 0.4)).toBe('Tăng 10 điểm phần trăm so với kỳ trước');
  expect(compareRates(0.451, 0.5)).toBe('Giảm 4,9 điểm phần trăm so với kỳ trước');
  expect(compareRates(0.3, 0)).toBe('Tăng 30 điểm phần trăm so với kỳ trước');
  expect(compareRates(0.3, null)).toContain('Kỳ trước không có giờ nào mở');
  expect(compareRates(null, 0.3)).toBe('Không so sánh được');
});

it('writes rates and dates', () => {
  expect(formatRate(0.45123)).toBe('45,1%');
  expect(formatFullDate('2026-01-05')).toBe('05/01/2026');
});

it.each([
  [0, 0],
  [3, 4],
  [100_000, 100_000],
  [4_300_000, 5_000_000],
  [6_000_000, 10_000_000],
])('draws values up to %i on an axis up to %i', (largest, top) => {
  expect(axisTop(largest)).toBe(top);
});
