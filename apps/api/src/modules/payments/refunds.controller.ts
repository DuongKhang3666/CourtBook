import {
  adminRefundListQuerySchema,
  adminRefundListResponseSchema,
  adminRefundSchema,
  paymentIdParamSchema,
  type AdminRefund,
  type AdminRefundListQuery,
  type AdminRefundListResponse,
  type User,
} from '@courtbook/shared';
import { Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { RefundsService } from './refunds.service';

@ApiTags('admin')
@Roles('ADMIN')
@Controller('admin/refunds')
@ApiUnauthorizedResponse({ description: 'UNAUTHORIZED: sign in first' })
@ApiForbiddenResponse({ description: 'Not an ADMIN' })
export class RefundsController {
  constructor(private readonly refunds: RefundsService) {}

  @Get()
  @ApiOperation({ summary: 'Money to give back, oldest payment first, then what is done' })
  @ApiQuery({ name: 'status', required: false, enum: ['REFUND_PENDING', 'REFUNDED'] })
  @ApiQuery({ name: 'page', required: false, type: Number, description: 'From 1' })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: '1-50, default 20' })
  @ApiOkResponse({ standardSchema: adminRefundListResponseSchema })
  async list(
    @Query(new ZodValidationPipe(adminRefundListQuerySchema)) query: AdminRefundListQuery,
  ): Promise<AdminRefundListResponse> {
    return adminRefundListResponseSchema.parse(await this.refunds.list(query));
  }

  @Post(':paymentId/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Mark a refund as done',
    description:
      'Moves no money: send it back first. It cannot be undone. Doing it again changes nothing ' +
      'and returns the same refund.',
  })
  @ApiParam({ name: 'paymentId', description: 'Payment id' })
  @ApiOkResponse({ standardSchema: adminRefundSchema })
  @ApiNotFoundResponse({ description: 'No such payment' })
  @ApiConflictResponse({ description: 'INVALID_STATUS: nothing to give back for this payment' })
  async complete(
    @CurrentUser() user: User,
    @Param(new ZodValidationPipe(paymentIdParamSchema)) { paymentId }: { paymentId: string },
  ): Promise<AdminRefund> {
    return adminRefundSchema.parse(await this.refunds.complete(user.id, paymentId));
  }
}
