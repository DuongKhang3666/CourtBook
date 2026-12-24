'use client';

import {
  adminVenueListResponseSchema,
  adminVenueSchema,
  type VenueStatus,
} from '@courtbook/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

const adminVenuesKey = ['admin', 'venues'] as const;

export function useAdminVenues(status: VenueStatus | undefined, page: number) {
  const query = new URLSearchParams({ ...(status && { status }), page: String(page) });
  return useQuery({
    queryKey: [...adminVenuesKey, status ?? 'all', page],
    queryFn: ({ signal }) =>
      api.request(`/admin/venues?${query}`, { schema: adminVenueListResponseSchema, signal }),
    // Owners send venues in while the admin is elsewhere
    refetchOnWindowFocus: 'always',
  });
}

/** Approve, or reject with a reason. */
export function useDecideVenue(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (decision: { approve: true } | { approve: false; reason: string }) =>
      decision.approve
        ? api.request(`/admin/venues/${id}/approve`, { method: 'POST', schema: adminVenueSchema })
        : api.request(`/admin/venues/${id}/reject`, {
            method: 'POST',
            body: { reason: decision.reason },
            schema: adminVenueSchema,
          }),
    // Also after a refusal: it mostly means that the list is out of date. Not waited for, or the
    // opened venue would leave the list before the answer is shown
    onSettled: () => void queryClient.invalidateQueries({ queryKey: adminVenuesKey }),
  });
}
