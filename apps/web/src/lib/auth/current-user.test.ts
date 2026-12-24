import type { User } from '@courtbook/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { useCurrentUser } from './session';

const user: User = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'khach@example.test',
  fullName: 'Nguyễn Văn A',
  phone: '0900000000',
  role: 'CUSTOMER',
};

function Probe() {
  const { data, isError } = useCurrentUser();
  return createElement('p', null, data === undefined && !isError ? 'unknown' : String(data?.email));
}

// renderToString takes the same snapshot as hydration does, so it stands in for the first render of
// a part of the page that hydrates after the answer has already arrived
test('says "not known yet" during hydration, even with the user already in the cache', () => {
  const client = new QueryClient();
  client.setQueryData(['auth', 'me'], user);

  const html = renderToString(createElement(QueryClientProvider, { client }, createElement(Probe)));

  expect(html).toBe('<p>unknown</p>');
});
