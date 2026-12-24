'use client';

import { VenueForm } from './venue-form';
import { useVenue } from './venue-shell';

export function VenueInfoTab() {
  return <VenueForm venue={useVenue()} />;
}
