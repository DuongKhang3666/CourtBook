import { BUSINESS_ERROR_MESSAGES, type VnpayCallback } from '@courtbook/shared';
import { HttpStatus, Logger } from '@nestjs/common';
import type { Env } from '../../common/config/env';
import { AppException } from '../../common/errors/app.exception';
import { vietnamTimestampOf } from '../availability/vietnam-time';
import { signatureOf } from './vnpay-signature';

const logger = new Logger('VNPay');

export type VnpayConfig = {
  tmnCode: string;
  hashSecret: string;
  payUrl: string;
  returnUrl: string;
};

/** For new payment links. The app also runs without a VNPay account, only paying answers 503. */
export function vnpayConfigOf(env: Env): VnpayConfig {
  const { VNP_TMN_CODE, VNP_HASH_SECRET, VNP_PAY_URL, VNP_RETURN_URL } = env;
  if (!VNP_TMN_CODE || !VNP_HASH_SECRET || !VNP_PAY_URL || !VNP_RETURN_URL) {
    throw notConfigured(env);
  }
  return {
    tmnCode: VNP_TMN_CODE,
    hashSecret: VNP_HASH_SECRET,
    payUrl: VNP_PAY_URL,
    returnUrl: VNP_RETURN_URL,
  };
}

/** Checking what VNPay sends needs only the secret. A missing URL must not stop an IPN. */
export function hashSecretOf(env: Env): string {
  if (!env.VNP_HASH_SECRET) throw notConfigured(env);
  return env.VNP_HASH_SECRET;
}

function notConfigured(env: Env): AppException {
  const names = ['VNP_TMN_CODE', 'VNP_HASH_SECRET', 'VNP_PAY_URL', 'VNP_RETURN_URL'] as const;
  logger.error(`Not configured, missing: ${names.filter((name) => !env[name]).join(', ')}`);
  return new AppException(
    'PAYMENT_UNAVAILABLE',
    BUSINESS_ERROR_MESSAGES.PAYMENT_UNAVAILABLE,
    HttpStatus.SERVICE_UNAVAILABLE,
  );
}

type PaymentRequest = {
  txnRef: string;
  /** In dong. */
  amount: number;
  /** Letters, digits and spaces only: VNPay allows no accents or special characters. */
  orderInfo: string;
  ipAddress: string;
  createdAt: Date;
  expiresAt: Date;
};

/** The VNPay page where the customer pays. Do not log it: it contains a valid signature. */
export function paymentUrlOf(config: VnpayConfig, request: PaymentRequest): string {
  const params = new URLSearchParams({
    vnp_Version: '2.1.0',
    vnp_Command: 'pay',
    vnp_TmnCode: config.tmnCode,
    // VNPay counts in hundredths of a dong
    vnp_Amount: String(request.amount * 100),
    vnp_CurrCode: 'VND',
    vnp_TxnRef: request.txnRef,
    vnp_OrderInfo: request.orderInfo,
    vnp_OrderType: 'other',
    vnp_Locale: 'vn',
    vnp_ReturnUrl: config.returnUrl,
    vnp_IpAddr: vnpayAddressOf(request.ipAddress),
    vnp_CreateDate: vietnamTimestampOf(request.createdAt),
    vnp_ExpireDate: vietnamTimestampOf(request.expiresAt),
  });
  params.set('vnp_SecureHash', signatureOf(params, config.hashSecret));
  return `${config.payUrl}?${params}`;
}

/** VNPay wants 7 to 45 characters, and `::1` (this same computer) has only 3. */
function vnpayAddressOf(ipAddress: string): string {
  const address = ipAddress.replace(/^::ffff:/, ''); // an IPv4 address written as IPv6
  return address.length < 7 ? '127.0.0.1' : address;
}

/** Named like our columns, so that the rules below fit a call of VNPay and a saved payment. */
type VnpayCodes = { responseCode: string | null; transactionStatus: string | null };

export const codesOf = (callback: VnpayCallback): VnpayCodes => ({
  responseCode: callback.vnp_ResponseCode,
  transactionStatus: callback.vnp_TransactionStatus,
});

/** Both codes must be 00. One of them alone also occurs when the money did not arrive. */
export const isPaid = ({ responseCode, transactionStatus }: VnpayCodes) =>
  responseCode === '00' && transactionStatus === '00';

/**
 * The money was taken, but VNPay suspects fraud (section 6.2 of the spec). vnp_ResponseCode 07 says
 * both. vnp_TransactionStatus 07 only says "suspected", so there the other code has to say "paid".
 */
export const isPaidButSuspected = ({ responseCode, transactionStatus }: VnpayCodes) =>
  responseCode === '07' || (responseCode === '00' && transactionStatus === '07');

/**
 * Every `vnp_` parameter as it arrived. Not checked, see `hasValidSignature`.
 *
 * The parameters are not taken from `request.query`: there a repeated one becomes an array, and
 * `a[b]=1` an object.
 */
export const payloadOf = (params: URLSearchParams): Record<string, string> =>
  Object.fromEntries([...params].filter(([name]) => name.startsWith('vnp_')));
