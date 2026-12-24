'use client';

import { ownerVenueListResponseSchema } from '@courtbook/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

export const ownerVenuesKey = ['owner', 'venues'] as const;

export function useOwnerVenues() {
  return useQuery({
    queryKey: ownerVenuesKey,
    queryFn: ({ signal }) =>
      api.request('/owner/venues', { schema: ownerVenueListResponseSchema, signal }),
    // An admin decides elsewhere: ask again when the owner comes back to the tab
    refetchOnWindowFocus: 'always',
  });
}
