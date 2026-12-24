'use client';

// Every booking call of the browser, checked against the contract in @courtbook/shared
import {
  availabilityResponseSchema,
  bookingSchema,
  myBookingsResponseSchema,
  quoteResponseSchema,
  type Booking,
  type BookingTab,
  type CreateBookingRequest,
} from '@courtbook/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

// Often enough to see a slot go, rare enough for a free server. TanStack Query pauses the timer
// while the tab is in the background and asks again as soon as the visitor comes back.
const GRID_REFRESH_MS = 60_000;
export const MY_BOOKINGS_PAGE_SIZE = 10;

export const availabilityKey = (venueId: string) => ['availability', venueId] as const;

export function useAvailability(venueId: string, date: string) {
  return useQuery({
    queryKey: [...availabilityKey(venueId), date],
    queryFn: ({ signal }) =>
      api.request(`/venues/${venueId}/availability?date=${date}`, {
        schema: availabilityResponseSchema,
        signal,
      }),
    staleTime: 0,
    refetchInterval: GRID_REFRESH_MS,
    refetchOnWindowFocus: 'always',
  });
}

/** The official amounts of a time range. Only the API knows the deposit rule. */
export function useQuote(request: CreateBookingRequest | null) {
  return useQuery({
    queryKey: ['quote', request?.courtId, request?.date, request?.startMinute, request?.endMinute],
    queryFn: ({ signal }) =>
      api.request('/bookings/quote', {
        method: 'POST',
        body: request,
        schema: quoteResponseSchema,
        signal,
      }),
    enabled: request !== null,
  });
}

export function useCreateBooking() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateBookingRequest) =>
      api.request('/bookings', { method: 'POST', body, schema: bookingSchema }),
    onSuccess(booking) {
      queryClient.setQueryData(['booking', booking.id], booking);
      void queryClient.invalidateQueries({ queryKey: ['my-bookings'] });
    },
  });
}

export function useBooking(id: string) {
  return useQuery<Booking>({
    queryKey: ['booking', id],
    queryFn: ({ signal }) => api.request(`/bookings/${id}`, { schema: bookingSchema, signal }),
    refetchOnWindowFocus: 'always',
  });
}

export function useMyBookings(tab: BookingTab, page: number) {
  return useQuery({
    queryKey: ['my-bookings', tab, page],
    queryFn: ({ signal }) =>
      api.request(`/me/bookings?tab=${tab}&page=${page}&limit=${MY_BOOKINGS_PAGE_SIZE}`, {
        schema: myBookingsResponseSchema,
        signal,
      }),
    refetchOnWindowFocus: 'always',
  });
}
