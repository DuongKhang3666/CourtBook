import { parseRefunds, refundsHref } from './refunds-url';

it('writes short addresses, reads them back and ignores nonsense', () => {
  expect(refundsHref('pending')).toBe('/admin/refunds');
  expect(refundsHref('done', 2)).toBe('/admin/refunds?status=done&page=2');
  expect(parseRefunds(new URLSearchParams('status=done&page=2'))).toEqual({
    tab: 'done',
    page: 2,
  });
  expect(parseRefunds(new URLSearchParams('status=x&page=-1'))).toEqual({
    tab: 'pending',
    page: 1,
  });
});
