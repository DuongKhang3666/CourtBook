import { createHmac, timingSafeEqual } from 'node:crypto';

// How VNPay signs, in both directions: all `vnp_` parameters sorted by name, encoded like a web
// form (a space becomes "+"), then HMAC-SHA512 with the secret. URLSearchParams encodes that way.
// https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html

const SIGNATURE = 'vnp_SecureHash';
const NOT_SIGNED = [SIGNATURE, 'vnp_SecureHashType'];

/** A repeated parameter stays in the text twice, so it never fits a signature made for one. */
export function dataToSign(params: URLSearchParams): string {
  const signed = new URLSearchParams(
    [...params].filter(([name]) => name.startsWith('vnp_') && !NOT_SIGNED.includes(name)),
  );
  signed.sort();
  return signed.toString();
}

export const signatureOf = (params: URLSearchParams, secret: string) =>
  createHmac('sha512', secret).update(dataToSign(params)).digest('hex');

export function hasValidSignature(params: URLSearchParams, secret: string): boolean {
  const signatures = params.getAll(SIGNATURE);
  if (signatures.length !== 1) return false;

  const given = Buffer.from(signatures[0]!);
  const expected = Buffer.from(signatureOf(params, secret));
  // `===` stops at the first different character, so its duration tells an attacker how much of a
  // guess was right. timingSafeEqual always takes the same time, but throws on different lengths.
  return given.length === expected.length && timingSafeEqual(given, expected);
}
