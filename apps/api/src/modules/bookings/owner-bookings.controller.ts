import {
  calendarQuerySchema,
  calendarResponseSchema,
  createBlockRequestSchema,
  createWalkInRequestSchema,
  idParamSchema,
  ownerBookingSchema,
  quoteResponseSchema,
  walkInQuoteRequestSchema,
  type CalendarQuery,
  type CalendarResponse,
  type CreateBlockRequest,
  type CreateWalkInRequest,
  type OwnerBooking,
  type QuoteResponse,
  type User,
  type WalkInQuoteRequest,
} from '@courtbook/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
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
import { RateLimit } from '../../common/http/rate-limit';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { OwnerBookingsService } from './owner-bookings.service';

const NOT_ALLOWED =
  'COURT_UNAVAILABLE (switched off, or the venue is not ACTIVE), TIME_IN_PAST, TOO_FAR_AHEAD, ' +
  'OUTSIDE_OPENING_HOURS';
const OVERLOADED = 'DATABASE_UNAVAILABLE: overloaded, try again';

@ApiTags('owner')
@Roles('OWNER')
@Controller('owner')
@ApiUnauthorizedResponse({ description: 'UNAUTHORIZED: sign in first' })
@ApiForbiddenResponse({ description: 'Not an OWNER' })
export class OwnerBookingsController {
  constructor(private readonly bookings: OwnerBookingsService) {}

  @Get('venues/:id/calendar')
  @ApiOperation({
    summary: 'Everything that takes a court of my venue, with the customers',
    description:
      'Cancelled and expired bookings are left out. A court that is switched off is listed only ' +
      'when it has a booking on these days.',
  })
  @ApiParam({ name: 'id', description: 'Venue id' })
  @ApiQuery({ name: 'from', description: 'YYYY-MM-DD, day of play in Vietnam' })
  @ApiQuery({ name: 'to', description: 'YYYY-MM-DD, included. At most 31 days' })
  @ApiOkResponse({ standardSchema: calendarResponseSchema })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR: wrong or too long date range' })
  @ApiNotFoundResponse({ description: 'No such venue of mine' })
  async calendar(
    @CurrentUser() user: User,
    @Param(new ZodValidationPipe(idParamSchema)) { id }: { id: string },
    @Query(new ZodValidationPipe(calendarQuerySchema)) query: CalendarQuery,
  ): Promise<CalendarResponse> {
    return calendarResponseSchema.parse(await this.bookings.calendar(user.id, id, query));
  }

  @Post('courts/:id/walk-ins/quote')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Price of a walk-in',
    description:
      'Also for a game that has started, which POST /bookings/quote refuses. Does not check ' +
      'whether the range is still free.',
  })
  @ApiParam({ name: 'id', description: 'Court id' })
  @ApiOkResponse({ standardSchema: quoteResponseSchema })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR: not 1 to 4 hours' })
  @ApiNotFoundResponse({ description: 'No such court of mine' })
  @ApiConflictResponse({ description: `${NOT_ALLOWED} or PRICE_NOT_SET` })
  async quoteWalkIn(
    @CurrentUser() user: User,
    @Param(new ZodValidationPipe(idParamSchema)) { id }: { id: string },
    @Body({
      schema: walkInQuoteRequestSchema,
      pipes: [new ZodValidationPipe(walkInQuoteRequestSchema)],
    })
    body: WalkInQuoteRequest,
  ): Promise<QuoteResponse> {
    return quoteResponseSchema.parse(await this.bookings.quoteWalkIn(user.id, id, body));
  }

  @Post('courts/:id/walk-ins')
  @RateLimit(60, 60)
  @ApiOperation({
    summary: 'Book for a customer at the counter',
    description:
      'CONFIRMED at once and without a deposit. The game may have started, but not ended. The ' +
      'API calculates the price, always for the whole range.',
  })
  @ApiParam({ name: 'id', description: 'Court id' })
  @ApiCreatedResponse({ standardSchema: ownerBookingSchema })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR: not 1 to 4 hours, or no name' })
  @ApiNotFoundResponse({ description: 'No such court of mine' })
  @ApiConflictResponse({ description: `SLOT_TAKEN, ${NOT_ALLOWED} or PRICE_NOT_SET` })
  @ApiTooManyRequestsResponse({ description: 'More than 60 requests in 1 minute' })
  @ApiServiceUnavailableResponse({ description: OVERLOADED })
  async createWalkIn(
    @CurrentUser() user: User,
    @Param(new ZodValidationPipe(idParamSchema)) { id }: { id: string },
    @Body({
      schema: createWalkInRequestSchema,
      pipes: [new ZodValidationPipe(createWalkInRequestSchema)],
    })
    body: CreateWalkInRequest,
  ): Promise<OwnerBooking> {
    return ownerBookingSchema.parse(await this.bookings.createWalkIn(user.id, id, body));
  }

  @Post('courts/:id/blocks')
  @RateLimit(60, 60)
  @ApiOperation({
    summary: 'Block hours of a court, for example for repairs',
    description:
      'Up to all opening hours of a day, at most 90 days ahead. Unblock with ' +
      'POST /bookings/:id/cancel.',
  })
  @ApiParam({ name: 'id', description: 'Court id' })
  @ApiCreatedResponse({ standardSchema: ownerBookingSchema })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR: the end is not after the start' })
  @ApiNotFoundResponse({ description: 'No such court of mine' })
  @ApiConflictResponse({ description: `SLOT_TAKEN, ${NOT_ALLOWED}` })
  @ApiTooManyRequestsResponse({ description: 'More than 60 requests in 1 minute' })
  @ApiServiceUnavailableResponse({ description: OVERLOADED })
  async createBlock(
    @CurrentUser() user: User,
    @Param(new ZodValidationPipe(idParamSchema)) { id }: { id: string },
    @Body({
      schema: createBlockRequestSchema,
      pipes: [new ZodValidationPipe(createBlockRequestSchema)],
    })
    body: CreateBlockRequest,
  ): Promise<OwnerBooking> {
    return ownerBookingSchema.parse(await this.bookings.createBlock(user.id, id, body));
  }

  @Post('bookings/:id/no-show')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'The customer did not come',
    description:
      'From the start of the game until 24 hours after its end, for ONLINE and WALK_IN. The ' +
      'venue keeps the deposit. Marking it again returns the same booking.',
  })
  @ApiParam({ name: 'id', description: 'Booking id' })
  @ApiOkResponse({ standardSchema: ownerBookingSchema })
  @ApiNotFoundResponse({ description: 'No such booking at my venues' })
  @ApiConflictResponse({
    description:
      'INVALID_STATUS: not started yet, over for more than 24 hours, a BLOCK, or a booking that ' +
      'is not CONFIRMED or COMPLETED',
  })
  @ApiServiceUnavailableResponse({ description: OVERLOADED })
  async markNoShow(
    @CurrentUser() user: User,
    @Param(new ZodValidationPipe(idParamSchema)) { id }: { id: string },
  ): Promise<OwnerBooking> {
    return ownerBookingSchema.parse(await this.bookings.markNoShow(user.id, id));
  }
}
