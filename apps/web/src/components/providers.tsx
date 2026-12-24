'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { isTemporaryError } from '@/lib/api';
import { watchSession } from '@/lib/auth/session';

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // Retrying a 4xx gives the same answer again
        retry: (failures, error) => failures < 1 && isTemporaryError(error),
        // By default TanStack Query pauses while the browser is offline, which leaves a button
        // spinning. 'always' sends the request, so the user gets the "no connection" message.
        networkMode: 'always',
        refetchOnReconnect: true,
      },
      mutations: { networkMode: 'always' },
    },
  });
}

export function Providers({ children }: { children: React.ReactNode }) {
  // In state so each browser session gets one client, and the server never shares one
  const [queryClient] = useState(createQueryClient);
  useEffect(() => watchSession(queryClient), [queryClient]);

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
