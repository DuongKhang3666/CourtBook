import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { vnpayReturnQuery } from './api';

jest.mock('@/lib/api', () => ({ api: { request: jest.fn() }, ApiError: class {} }));

const request = jest.mocked(api.request);
const search = '?vnp_OrderInfo=Tien+coc&vnp_SecureHash=abc';

beforeAll(() => {
  Object.assign(globalThis, { window: { location: { search } } });
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, 'window');
});

// In development React mounts every component twice: subscribe, unsubscribe, subscribe again
it('asks once, with the query as it stands in the address', async () => {
  request.mockImplementation(() => new Promise(() => {}));
  const client = new QueryClient();
  const observer = new QueryObserver(client, vnpayReturnQuery('key'));

  observer.subscribe(() => {})();
  const stop = observer.subscribe(() => {});
  await Promise.resolve();

  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0]![0]).toBe(`/payments/vnpay/return${search}`);
  stop();
  client.clear();
});
