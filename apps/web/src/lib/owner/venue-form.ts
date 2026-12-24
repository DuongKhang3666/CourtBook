// What the venue form holds and what it sends
import type {
  CreateVenueRequest,
  OwnerVenue,
  UpdateVenueRequest,
  createVenueRequestSchema,
} from '@courtbook/shared';
import type { z } from 'zod';

export type VenueFormValues = z.input<typeof createVenueRequestSchema>;

export const emptyVenue: VenueFormValues = {
  name: '',
  description: '',
  address: '',
  district: '',
  city: '',
  phone: '',
  openMinute: 6 * 60,
  closeMinute: 22 * 60,
  imageUrls: [],
};

export const valuesOfVenue = ({
  name,
  description,
  address,
  district,
  city,
  phone,
  openMinute,
  closeMinute,
  imageUrls,
}: OwnerVenue): VenueFormValues => ({
  name,
  description,
  address,
  district,
  city,
  phone,
  openMinute,
  closeMinute,
  imageUrls,
});

/**
 * The body of the PATCH: what differs from what is saved, or null when nothing does. A rejected
 * venue sends everything, because saving is what submits it again, also without a change.
 */
export function changesOf(
  values: CreateVenueRequest,
  saved: OwnerVenue,
): UpdateVenueRequest | null {
  if (saved.status === 'REJECTED') return values;
  const before = valuesOfVenue(saved);
  const changed = Object.entries(values).filter(
    ([name, value]) =>
      JSON.stringify(value) !== JSON.stringify(before[name as keyof typeof before]),
  );
  return changed.length > 0 ? (Object.fromEntries(changed) as UpdateVenueRequest) : null;
}

/** Fewer opening hours than before: bookings made in the lost hours stay. */
export const narrowsHours = (
  next: { openMinute: number; closeMinute: number },
  saved: { openMinute: number; closeMinute: number },
) => next.openMinute > saved.openMinute || next.closeMinute < saved.closeMinute;
