'use client';

import {
  bookingSchema,
  calendarResponseSchema,
  ownerBookingSchema,
  ownerCourtSchema,
  ownerVenueListResponseSchema,
  ownerVenueSchema,
  quoteResponseSchema,
  reportSummaryResponseSchema,
  type CreateBlockRequest,
  type CreateCourtRequest,
  type CreateVenueRequest,
  type CreateWalkInRequest,
  type OwnerCourt,
  type OwnerVenue,
  type ReplacePriceRulesRequest,
  type ReportSummaryQuery,
  type UpdateCourtRequest,
  type UpdateVenueRequest,
  type WalkInQuoteRequest,
} from '@courtbook/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export const ownerVenuesKey = ['owner', 'venues'] as const;
export const ownerVenueKey = (id: string) => ['owner', 'venue', id] as const;

export function useOwnerVenues() {
  return useQuery({
    queryKey: ownerVenuesKey,
    queryFn: ({ signal }) =>
      api.request('/owner/venues', { schema: ownerVenueListResponseSchema, signal }),
    // An admin decides elsewhere: ask again when the owner comes back to the tab
    refetchOnWindowFocus: 'always',
  });
}

export function useOwnerVenue(id: string) {
  return useQuery<OwnerVenue>({
    queryKey: ownerVenueKey(id),
    queryFn: ({ signal }) =>
      api.request(`/owner/venues/${id}`, { schema: ownerVenueSchema, signal }),
    refetchOnWindowFocus: 'always',
  });
}

/** Keeps the cached venue and list in step with what the API just answered. */
function useStoreVenue() {
  const queryClient = useQueryClient();
  return (venue: OwnerVenue) => {
    queryClient.setQueryData(ownerVenueKey(venue.id), venue);
    void queryClient.invalidateQueries({ queryKey: ownerVenuesKey });
  };
}

export function useCreateVenue() {
  return useMutation({
    mutationFn: (body: CreateVenueRequest) =>
      api.request('/owner/venues', { method: 'POST', body, schema: ownerVenueSchema }),
    onSuccess: useStoreVenue(),
  });
}

export function useUpdateVenue(id: string) {
  return useMutation({
    mutationFn: (body: UpdateVenueRequest) =>
      api.request(`/owner/venues/${id}`, { method: 'PATCH', body, schema: ownerVenueSchema }),
    onSuccess: useStoreVenue(),
  });
}

/** The court endpoints answer with the court alone: put it into the cached venue. */
function useStoreCourt(venueId: string) {
  const queryClient = useQueryClient();
  return (court: OwnerCourt) => {
    queryClient.setQueryData<OwnerVenue>(ownerVenueKey(venueId), (venue) => {
      if (!venue) return venue;
      const isNew = !venue.courts.some((item) => item.id === court.id);
      return {
        ...venue,
        courts: isNew
          ? [...venue.courts, court]
          : venue.courts.map((item) => (item.id === court.id ? court : item)),
      };
    });
    // The server decides the order of the courts
    void queryClient.invalidateQueries({ queryKey: ownerVenueKey(venueId) });
  };
}

export function useCreateCourt(venueId: string) {
  return useMutation({
    mutationFn: (body: CreateCourtRequest) =>
      api.request(`/owner/venues/${venueId}/courts`, {
        method: 'POST',
        body,
        schema: ownerCourtSchema,
      }),
    onSuccess: useStoreCourt(venueId),
  });
}

export function useUpdateCourt(venueId: string) {
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateCourtRequest & { id: string }) =>
      api.request(`/owner/courts/${id}`, { method: 'PATCH', body, schema: ownerCourtSchema }),
    onSuccess: useStoreCourt(venueId),
  });
}

export function useReplacePriceRules(venueId: string) {
  return useMutation({
    mutationFn: ({ courtId, ...body }: ReplacePriceRulesRequest & { courtId: string }) =>
      api.request(`/owner/courts/${courtId}/price-rules`, {
        method: 'PUT',
        body,
        schema: ownerCourtSchema,
      }),
    onSuccess: useStoreCourt(venueId),
  });
}

/** Nothing is asked while the filter is wrong. */
export function useReport(filter: ReportSummaryQuery | undefined) {
  return useQuery({
    queryKey: ['owner', 'report', filter?.venueId ?? 'all', filter?.from, filter?.to],
    enabled: filter !== undefined,
    queryFn: ({ signal }) => {
      const { venueId, from, to } = filter!;
      const query = new URLSearchParams({ ...(venueId && { venueId }), from, to });
      return api.request(`/owner/reports/summary?${query}`, {
        schema: reportSummaryResponseSchema,
        signal,
      });
    },
    // Bookings arrive while the owner is elsewhere
    refetchOnWindowFocus: 'always',
  });
}

export function useCalendar(venueId: string | undefined, from: string, to: string) {
  return useQuery({
    queryKey: ['owner', 'calendar', venueId, from, to],
    enabled: venueId !== undefined,
    queryFn: ({ signal }) =>
      api.request(`/owner/venues/${venueId}/calendar?from=${from}&to=${to}`, {
        schema: calendarResponseSchema,
        signal,
      }),
    // Customers book while the owner watches: the same pace as their grid
    refetchInterval: 60_000,
    refetchOnWindowFocus: 'always',
  });
}

/** What a booking at the counter costs, also for a game that has started. */
export function useWalkInQuote(courtId: string, range: WalkInQuoteRequest | null) {
  return useQuery({
    queryKey: [
      'owner',
      'walk-in-quote',
      courtId,
      range?.date,
      range?.startMinute,
      range?.endMinute,
    ],
    queryFn: ({ signal }) =>
      api.request(`/owner/courts/${courtId}/walk-ins/quote`, {
        method: 'POST',
        body: range,
        schema: quoteResponseSchema,
        signal,
      }),
    enabled: range !== null,
    // An old price must never be shown again
    gcTime: 0,
  });
}

/** Everything that depends on the bookings, after one of them changed. */
function useRefreshBookings() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      [['owner', 'calendar'], ['owner', 'report'], ['availability']].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    );
}

export function useCreateWalkIn() {
  return useMutation({
    mutationFn: ({ courtId, body }: { courtId: string; body: CreateWalkInRequest }) =>
      api.request(`/owner/courts/${courtId}/walk-ins`, {
        method: 'POST',
        body,
        schema: ownerBookingSchema,
      }),
    // Also after a refusal: somebody else may have taken the hours. Waited for, so that the grid
    // is already right when the form closes
    onSettled: useRefreshBookings(),
  });
}

export function useCreateBlock() {
  return useMutation({
    mutationFn: ({ courtId, body }: { courtId: string; body: CreateBlockRequest }) =>
      api.request(`/owner/courts/${courtId}/blocks`, {
        method: 'POST',
        body,
        schema: ownerBookingSchema,
      }),
    onSettled: useRefreshBookings(),
  });
}

/** Also how blocked hours are opened again. */
export function useCancelByOwner() {
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      api.request(`/bookings/${id}/cancel`, {
        method: 'POST',
        body: { reason: reason.trim() || undefined },
        schema: bookingSchema,
      }),
    onSettled: useRefreshBookings(),
  });
}

export function useMarkNoShow() {
  return useMutation({
    mutationFn: (id: string) =>
      api.request(`/owner/bookings/${id}/no-show`, { method: 'POST', schema: ownerBookingSchema }),
    onSettled: useRefreshBookings(),
  });
}
