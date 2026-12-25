import {
  createPaymentResponseSchema,
  idParamSchema,
  vnpayIpnResponseSchema,
  vnpayReturnResponseSchema,
  type CreatePaymentResponse,
  type User,
  type VnpayIpnResponse,
  type VnpayReturnResponse,
} from '@courtbook/shared';
import { applyDecorators, Controller, Get, Header, Ip, Param, Post, Req } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { RateLimit } from '../../common/http/rate-limit';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe';
import { CurrentUser, Public, Roles } from '../auth/auth.decorators';
import { IpnService } from './ipn.service';
import { PaymentsService } from './payments.service';

/** Exactly what was sent, without the "?". `request.query` has already been interpreted. */
const rawQueryOf = ({ originalUrl }: Request) => originalUrl.split('?').slice(1).join('?');

const ApiVnpayQuery = () =>
  applyDecorators(
    ...[
      ['vnp_TxnRef', 'Number of the payment attempt'],
      ['vnp_Amount', 'Dong times 100'],
      ['vnp_ResponseCode', '00 when paid'],
      ['vnp_TransactionStatus', '00 when paid'],
      ['vnp_SecureHash', 'HMAC-SHA512 of all other vnp_ parameters'],
    ].map(([name, description]) => ApiQuery({ name: name!, description, type: String })),
  );

@ApiTags('payments')
@Controller()
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly ipn: IpnService,
  ) {}

  @Post('bookings/:id/payments')
  @Roles('CUSTOMER')
  // Every call saves a row, so a script must not be able to repeat it without end
  @RateLimit(30, 60)
  @ApiCookieAuth()
  @ApiOperation({
    summary: 'Get a VNPay link to pay the deposit of my booking',
    description:
      'Send the browser to paymentUrl. Every call is a new attempt with its own txnRef. The link ' +
      'expires together with the hold. Being sent back from VNPay does not confirm anything: ' +
      'poll GET /bookings/:id.',
  })
  @ApiParam({ name: 'id', description: 'Booking id' })
  @ApiCreatedResponse({ standardSchema: createPaymentResponseSchema })
  @ApiUnauthorizedResponse({ description: 'UNAUTHORIZED: sign in first' })
  @ApiForbiddenResponse({ description: 'Not a CUSTOMER' })
  @ApiNotFoundResponse({ description: 'No such booking of mine' })
  @ApiConflictResponse({
    description:
      'HOLD_EXPIRED: the hold is over or has less than 1 minute left. ' +
      'INVALID_STATUS: already paid or cancelled.',
  })
  @ApiTooManyRequestsResponse({ description: 'More than 30 requests in 1 minute' })
  @ApiServiceUnavailableResponse({
    description:
      'PAYMENT_UNAVAILABLE: VNPay is not configured. DATABASE_UNAVAILABLE: overloaded, try again',
  })
  async create(
    @CurrentUser() user: User,
    @Param(new ZodValidationPipe(idParamSchema)) { id }: { id: string },
    @Ip() ipAddress: string,
  ): Promise<CreatePaymentResponse> {
    return createPaymentResponseSchema.parse(
      await this.payments.createLink(user.id, id, ipAddress),
    );
  }

  // No rate limit: all calls of VNPay come from the same few addresses. IpnService limits what
  // strangers can store.
  @Get('payments/vnpay/ipn')
  @Public()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Payment result, called by the server of VNPay',
    description:
      'The only place that confirms a payment. Always HTTP 200, the result is in RspCode: ' +
      '00 saved, 01 unknown payment, 02 already processed, 04 wrong amount, 97 wrong signature, ' +
      '99 anything else. VNPay calls again after 01, 04, 97 and 99.',
  })
  @ApiVnpayQuery()
  @ApiOkResponse({ standardSchema: vnpayIpnResponseSchema })
  handleIpn(@Req() request: Request): Promise<VnpayIpnResponse> {
    return this.ipn.handle(rawQueryOf(request));
  }

  @Get('payments/vnpay/return')
  @Public()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Read the parameters VNPay added to the return page',
    description:
      'Changes nothing. Pass on the query of the page unchanged, then poll GET /bookings/:id for ' +
      'the real status. bookingId is null when the signature is wrong or the payment is unknown.',
  })
  @ApiVnpayQuery()
  @ApiOkResponse({ standardSchema: vnpayReturnResponseSchema })
  @ApiServiceUnavailableResponse({ description: 'PAYMENT_UNAVAILABLE: VNPay is not configured' })
  async readReturn(@Req() request: Request): Promise<VnpayReturnResponse> {
    return vnpayReturnResponseSchema.parse(await this.payments.readReturn(rawQueryOf(request)));
  }
}
