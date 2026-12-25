'use client';

// Every booking call of the browser, checked against the contract in @courtbook/shared
import {
  availabilityResponseSchema,
  bookingSchema,
  createPaymentResponseSchema,
  myBookingsResponseSchema,
  quoteResponseSchema,
  vnpayReturnResponseSchema,
  type Booking,
  type BookingTab,
  type CreateBookingRequest,
} from '@courtbook/shared';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '@/lib/api';
import { vietnamMoment } from '@/lib/format';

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

/**
 * The official amounts of a time range. Only the API knows the deposit rule.
 * `gridTotal` is what the cells of the grid add up to. It is part of the key, so new prices on the
 * grid ask for a new quote, exactly once: there is nothing that could loop.
 */
export function useQuote(request: CreateBookingRequest | null, gridTotal: number | null) {
  return useQuery({
    queryKey: [
      'quote',
      request?.courtId,
      request?.date,
      request?.startMinute,
      request?.endMinute,
      gridTotal,
    ],
    queryFn: ({ signal }) =>
      api.request('/bookings/quote', {
        method: 'POST',
        body: request,
        schema: quoteResponseSchema,
        signal,
      }),
    enabled: request !== null,
    // An old quote must never be shown again for a price that came back
    gcTime: 0,
    // While quote and grid disagree one of them is old: ask again at the pace of the grid
    refetchInterval: (query) =>
      query.state.data && query.state.data.totalAmount !== gridTotal ? GRID_REFRESH_MS : false,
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

/**
 * A new attempt to pay the deposit, then the browser leaves for VNPay. The payment link is used
 * once and thrown away: it is not returned, so it is not kept in any cache.
 */
export function usePayDeposit(bookingId: string) {
  return useMutation({
    gcTime: 0,
    mutationFn: async () => {
      const { paymentUrl } = await api.request(`/bookings/${bookingId}/payments`, {
        method: 'POST',
        schema: createPaymentResponseSchema,
      });
      const url = new URL(paymentUrl);
      // "javascript:" is a valid URL too
      if (url.protocol !== 'https:') {
        throw new ApiError('INVALID_RESPONSE', 'Đường dẫn thanh toán không hợp lệ.', 200);
      }
      window.location.assign(url);
    },
  });
}

/** Cancels my booking. Sending it twice is safe: the second answer is the same booking. */
export function useCancelBooking(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api.request(`/bookings/${id}/cancel`, { method: 'POST', body: {}, schema: bookingSchema }),
    onSuccess(booking) {
      queryClient.setQueryData(['booking', id], booking);
      void queryClient.invalidateQueries({ queryKey: ['my-bookings'] });
      void queryClient.invalidateQueries({ queryKey: ['availability'] });
    },
  });
}

export function useBooking(
  id: string,
  /** Milliseconds until the next request, or false to stop asking */
  pollEvery?: (booking: Booking) => number | false,
) {
  return useQuery<Booking>({
    queryKey: ['booking', id],
    queryFn: ({ signal }) => api.request(`/bookings/${id}`, { schema: bookingSchema, signal }),
    refetchOnWindowFocus: 'always',
    refetchInterval: (query) =>
      pollEvery && query.state.data ? pollEvery(query.state.data) : false,
  });
}

/**
 * Asks the API what the query VNPay added to the address says. The answer is for display only, it
 * does not say that anybody paid. `key` only tells one address from another.
 */
export const vnpayReturnQuery = (key: string) =>
  queryOptions({
    queryKey: ['vnpay-return', key],
    // The query goes on as VNPay wrote it, because the signature covers that text. It is read here,
    // in the request itself: this only runs in the browser, rendering also happens on the server.
    // No `signal`: with it, the double mount of development would cancel the request and send it
    // once more. Without it the second mount waits for the request that is on its way.
    queryFn: () =>
      api.request(`/payments/vnpay/return${window.location.search}`, {
        schema: vnpayReturnResponseSchema,
      }),
    staleTime: Infinity,
    gcTime: 0,
  });

export const useVnpayReturn = (key: string) => useQuery(vnpayReturnQuery(key));

/**
 * The customer's unpaid holds, as ranges of a day in Vietnam, so that the grid can tell them from
 * those of others. A customer can have two at most, so one long page is enough.
 */
export function useMyHolds(enabled: boolean) {
  return useQuery({
    queryKey: ['my-bookings', 'holds'],
    queryFn: ({ signal }) =>
      api.request('/me/bookings?tab=UPCOMING&limit=50', {
        schema: myBookingsResponseSchema,
        signal,
      }),
    select: ({ items }) =>
      items
        .filter((booking) => booking.status === 'PENDING_PAYMENT')
        .map((booking) => {
          const { date, minute } = vietnamMoment(booking.startAt);
          const length = (Date.parse(booking.endAt) - Date.parse(booking.startAt)) / 60_000;
          return {
            bookingId: booking.id,
            courtId: booking.court.id,
            date,
            startMinute: minute,
            endMinute: minute + length,
          };
        }),
    enabled,
    staleTime: 0,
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
