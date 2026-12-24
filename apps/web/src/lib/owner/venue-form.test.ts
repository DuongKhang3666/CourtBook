import { createVenueRequestSchema, type OwnerVenue } from '@courtbook/shared';
import { changesOf, narrowsHours, valuesOfVenue } from './venue-form';

const saved = {
  id: '2b1f6f0e-8a1d-4a53-9f55-1c0f3f7f0a11',
  slug: 'san-a',
  name: 'Sân A',
  description: '',
  address: '1 Đường B',
  district: 'Quận 1',
  city: 'TP. Hồ Chí Minh',
  phone: '0900000000',
  openMinute: 360,
  closeMinute: 1320,
  imageUrls: [],
  courts: [],
  status: 'ACTIVE',
  rejectionReason: null,
} as OwnerVenue;

const sent = (changes: object = {}) =>
  createVenueRequestSchema.parse({ ...valuesOfVenue(saved), ...changes });

it('sends only what changed, and nothing when nothing did', () => {
  expect(changesOf(sent(), saved)).toBeNull();
  // Written differently, saved the same
  expect(changesOf(sent({ phone: '0900 000 000' }), saved)).toBeNull();
  expect(changesOf(sent({ name: 'Sân B', closeMinute: 1260 }), saved)).toEqual({
    name: 'Sân B',
    closeMinute: 1260,
  });
});

it('sends everything for a rejected venue, so that saving submits it again', () => {
  expect(changesOf(sent(), { ...saved, status: 'REJECTED' })).toEqual(sent());
});

it.each([
  [360, 1320, false],
  [300, 1440, false],
  [390, 1320, true],
  [360, 1290, true],
  [420, 1440, true],
])('%i to %i narrows the hours: %s', (openMinute, closeMinute, narrows) => {
  expect(narrowsHours({ openMinute, closeMinute }, saved)).toBe(narrows);
});
