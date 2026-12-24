import {
  adminVenueListQuerySchema,
  adminVenueListResponseSchema,
  adminVenueSchema,
  idParamSchema,
  rejectVenueRequestSchema,
  type AdminVenue,
  type AdminVenueListQuery,
  type AdminVenueListResponse,
  type RejectVenueRequest,
} from '@courtbook/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe';
import { Roles } from '../auth/auth.decorators';
import { AdminVenuesService } from './admin-venues.service';

const NOT_PENDING = 'INVALID_STATUS: the venue is not PENDING_APPROVAL';

@ApiTags('admin')
@Roles('ADMIN')
@Controller('admin/venues')
export class AdminVenuesController {
  constructor(private readonly venues: AdminVenuesService) {}

  @Get()
  @ApiOperation({ summary: 'Venues of every owner, oldest first' })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'SUSPENDED'],
  })
  @ApiQuery({ name: 'page', required: false, type: Number, description: 'From 1' })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: '1-50, default 20' })
  @ApiOkResponse({ standardSchema: adminVenueListResponseSchema })
  async list(
    @Query(new ZodValidationPipe(adminVenueListQuerySchema)) query: AdminVenueListQuery,
  ): Promise<AdminVenueListResponse> {
    return adminVenueListResponseSchema.parse(await this.venues.list(query));
  }

  @Get(':id')
  @ApiOperation({ summary: 'One venue with its courts and prices, in any status' })
  @ApiParam({ name: 'id', description: 'Venue id' })
  @ApiOkResponse({ standardSchema: adminVenueSchema })
  @ApiNotFoundResponse({ description: 'No such venue' })
  async detail(
    @Param(new ZodValidationPipe(idParamSchema)) { id }: { id: string },
  ): Promise<AdminVenue> {
    return adminVenueSchema.parse(await this.venues.detail(id));
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve a pending venue' })
  @ApiParam({ name: 'id', description: 'Venue id' })
  @ApiOkResponse({ standardSchema: adminVenueSchema })
  @ApiNotFoundResponse({ description: 'No such venue' })
  @ApiConflictResponse({ description: NOT_PENDING })
  async approve(
    @Param(new ZodValidationPipe(idParamSchema)) { id }: { id: string },
  ): Promise<AdminVenue> {
    return adminVenueSchema.parse(await this.venues.approve(id));
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reject a pending venue with a reason' })
  @ApiParam({ name: 'id', description: 'Venue id' })
  @ApiOkResponse({ standardSchema: adminVenueSchema })
  @ApiNotFoundResponse({ description: 'No such venue' })
  @ApiConflictResponse({ description: NOT_PENDING })
  async reject(
    @Param(new ZodValidationPipe(idParamSchema)) { id }: { id: string },
    @Body({
      schema: rejectVenueRequestSchema,
      pipes: [new ZodValidationPipe(rejectVenueRequestSchema)],
    })
    body: RejectVenueRequest,
  ): Promise<AdminVenue> {
    return adminVenueSchema.parse(await this.venues.reject(id, body.reason));
  }
}
