// `next dev` renders the page on the server, with the address of the request. There is no `window`
// there, and the build never tries: its page is made ahead of time, without an address. So the
// browser tests cannot notice. This renders the same way, in Node.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { PaymentResultView } from './payment-result';

let address = '';

jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(address),
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
}));

it.each([
  ['back from VNPay', 'vnp_TxnRef=X&vnp_SecureHash=abc', 'Đang đọc kết quả thanh toán'],
  ['read already', 'booking=2b1f6f0e-8a1d-4a53-9f55-1c0f3f7f0a11', 'Đang kiểm tra đăng nhập'],
  ['nothing to show', '', 'Chưa có kết quả nào để xem'],
])('renders on the server: %s', (_name, search, text) => {
  address = search;
  const html = renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <PaymentResultView />
    </QueryClientProvider>,
  );
  expect(html).toContain(text);
});
