// The public venue data, read by Server Components so that the HTML already contains it (SEO, and
// no spinner on the first view). The server calls the API directly at API_URL: the /api rewrite is
// for the browser. No cookies are sent, so nothing here depends on who is looking.
import {
  districtListResponseSchema,
  venueDetailSchema,
  venueListResponseSchema,
  venueSlugParamSchema,
  RESERVED_VENUE_SLUGS,
} from '@courtbook/shared';
import { cache } from 'react';
import type { z } from 'zod';
import { ApiError, errorFromResponse, networkError } from '@/lib/api/error';
import { readResponse } from '@/lib/api/response';

const API_URL = process.env.API_URL ?? 'http://localhost:4000';

// A sleeping free server needs about a minute to wake. Meanwhile the page shows its frame and says
// why (WakingNotice). Pages that wait here allow their function to run longer than this.
const TIMEOUT_MS = 60_000;

async function get<S extends z.ZodType>(path: string, schema: S): Promise<z.output<S>> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/v1${path}`, {
      // Free hours change by the minute: always ask, never reuse an old answer
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw networkError();
  }
  if (!response.ok) throw await errorFromResponse(response);
  return readResponse(response, schema);
}

export type VenueListParams = {
  q?: string;
  district?: string;
  sport?: string;
  date?: string;
  page?: number;
  limit: number;
};

export function getVenues(params: VenueListParams) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) query.set(key, String(value));
  }
  return get(`/venues?${query}`, venueListResponseSchema);
}

export const getDistricts = () => get('/venues/districts', districtListResponseSchema);

/**
 * Null when there is no such venue. `cache` shares one call between the page and its metadata.
 */
export const getVenue = cache(async (slug: string) => {
  // "." and ".." would change the path, and reserved names are other routes of the API
  const isPossible =
    venueSlugParamSchema.safeParse({ slug }).success &&
    !['.', '..', ...RESERVED_VENUE_SLUGS].includes(slug);
  if (!isPossible) return null;
  try {
    return await get(`/venues/${encodeURIComponent(slug)}`, venueDetailSchema);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
});

export type Loaded<T> = { data: T; error?: never } | { data?: never; error: string };

/** For pages: an API failure becomes a message to show with a retry button. */
export async function load<T>(request: Promise<T>): Promise<Loaded<T>> {
  try {
    return { data: await request };
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    console.error(`API call failed: ${error.code} ${error.status} ${error.requestId}`);
    const serverFault =
      error.status === 0 || error.status >= 500 || error.code === 'INVALID_RESPONSE';
    return {
      error: serverFault
        ? 'Máy chủ đang khởi động hoặc gặp sự cố. Đợi vài giây rồi thử lại.'
        : error.message,
    };
  }
}
