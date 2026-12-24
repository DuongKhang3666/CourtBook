import {
  createPaymentResponseSchema,
  idParamSchema,
  type CreatePaymentResponse,
  type User,
} from '@courtbook/shared';
import { Controller, Ip, Param, Post } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { RateLimit } from '../../common/http/rate-limit';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { PaymentsService } from './payments.service';

@ApiTags('payments')
@Controller()
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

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
    description: 'VNPay is not configured, or the API is overloaded',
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
}
