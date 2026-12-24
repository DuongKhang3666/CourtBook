import { randomInt } from 'node:crypto';

// Without 0, O, 1, I and L, which are easy to mix up on the phone
const CHARACTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const LENGTH = 6;

/**
 * About 887 million codes. Two bookings can still draw the same one: the unique index in the
 * database refuses the second, and the caller tries again with a new code.
 */
export function newBookingCode(): string {
  const random = Array.from({ length: LENGTH }, () => CHARACTERS[randomInt(CHARACTERS.length)]);
  return `CB${random.join('')}`;
}
