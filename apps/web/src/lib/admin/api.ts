'use client';

import {
  adminRefundListResponseSchema,
  adminRefundSchema,
  adminVenueListResponseSchema,
  adminVenueSchema,
  type RefundStatus,
  type VenueStatus,
} from '@courtbook/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

const adminVenuesKey = ['admin', 'venues'] as const;

export function useAdminVenues(status: VenueStatus | undefined, page: number, enabled: boolean) {
  const query = new URLSearchParams({ ...(status && { status }), page: String(page) });
  return useQuery({
    queryKey: [...adminVenuesKey, status ?? 'all', page],
    enabled,
    queryFn: ({ signal }) =>
      api.request(`/admin/venues?${query}`, { schema: adminVenueListResponseSchema, signal }),
    // Owners send venues in while the admin is elsewhere
    refetchOnWindowFocus: 'always',
  });
}

/** One venue with everything there is to check. `id` is undefined when the address has none. */
export function useAdminVenue(id: string | undefined) {
  return useQuery({
    queryKey: [...adminVenuesKey, 'one', id],
    enabled: id !== undefined,
    queryFn: ({ signal }) =>
      api.request(`/admin/venues/${id}`, { schema: adminVenueSchema, signal }),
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

const refundsKey = ['admin', 'refunds'] as const;

export function useAdminRefunds(status: RefundStatus | undefined, page: number) {
  const query = new URLSearchParams({ ...(status && { status }), page: String(page) });
  return useQuery({
    queryKey: [...refundsKey, status ?? 'all', page],
    queryFn: ({ signal }) =>
      api.request(`/admin/refunds?${query}`, { schema: adminRefundListResponseSchema, signal }),
    // Money to give back appears while the admin is at the bank
    refetchOnWindowFocus: 'always',
  });
}

/** Records that the money was sent. It moves no money. */
export function useCompleteRefund() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (paymentId: string) =>
      api.request(`/admin/refunds/${paymentId}/complete`, {
        method: 'POST',
        schema: adminRefundSchema,
      }),
    // Waited for, so that the row is never offered again while the list is old
    onSettled: () => queryClient.invalidateQueries({ queryKey: refundsKey }),
  });
}
