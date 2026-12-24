import type { OwnerVenue, PriceRule } from '@courtbook/shared';
import type { Prisma } from '../../generated/prisma/client';
import { priceRuleSelect, sortCourts, toOwnerCourt } from '../courts/court.mapper';

export const imageQuery = {
  select: { url: true },
  orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
} satisfies Prisma.VenueImageFindManyArgs;

export const ownerVenueInclude = {
  images: imageQuery,
  courts: { include: { priceRules: { select: priceRuleSelect } } },
} satisfies Prisma.VenueInclude;

type OwnerVenueRow = Prisma.VenueGetPayload<{ include: typeof ownerVenueInclude }>;

export function toOwnerVenue(venue: OwnerVenueRow): OwnerVenue {
  return {
    ...venue,
    imageUrls: venue.images.map((image) => image.url),
    courts: sortCourts(venue.courts).map((court) =>
      toOwnerCourt({ ...court, priceRules: court.priceRules as PriceRule[] }),
    ),
  };
}
