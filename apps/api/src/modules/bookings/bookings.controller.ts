import {
  bookingSchema,
  cancelBookingRequestSchema,
  createBookingRequestSchema,
  idParamSchema,
  myBookingsQuerySchema,
  myBookingsResponseSchema,
  quoteRequestSchema,
  quoteResponseSchema,
  type Booking,
  type CancelBookingRequest,
  type CreateBookingRequest,
  type MyBookingsQuery,
  type MyBookingsResponse,
  type QuoteRequest,
  type QuoteResponse,
  type User,
} from '@courtbook/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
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
import { RateLimit } from '../../common/http/rate-limit';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe';
import { CurrentUser, Public, Roles } from '../auth/auth.decorators';
import { BookingsService } from './bookings.service';

const BAD_RANGE = 'VALIDATION_ERROR: not 1 to 4 hours, or not on minute 00 or 30';
const NOT_BOOKABLE =
  'COURT_UNAVAILABLE, TIME_IN_PAST, TOO_FAR_AHEAD, OUTSIDE_OPENING_HOURS or PRICE_NOT_SET';

@ApiTags('bookings')
@Controller()
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Post('bookings/quote')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Price and deposit of a time range',
    description:
      'Does not check whether the range is still free. Only POST /bookings decides that.',
  })
  @ApiOkResponse({ standardSchema: quoteResponseSchema })
  @ApiBadRequestResponse({ description: BAD_RANGE })
  @ApiConflictResponse({ description: NOT_BOOKABLE })
  async quote(
    @Body({ schema: quoteRequestSchema, pipes: [new ZodValidationPipe(quoteRequestSchema)] })
    body: QuoteRequest,
  ): Promise<QuoteResponse> {
    return quoteResponseSchema.parse(await this.bookings.quote(body));
  }

  @Post('bookings')
  @Roles('CUSTOMER')
  // Per IP address, which an office or a mobile network shares. One customer cannot hold more
  // than 2 slots anyway, so this only has to stop scripts.
  @RateLimit(30, 60)
  @ApiOperation({
    summary: 'Hold a slot for 10 minutes',
    description:
      'Sending the same court and time again while it is on hold returns the same booking, with ' +
      'the same holdExpiresAt.',
  })
  @ApiCreatedResponse({ standardSchema: bookingSchema })
  @ApiBadRequestResponse({ description: BAD_RANGE })
  @ApiUnauthorizedResponse({ description: 'UNAUTHORIZED: sign in first' })
  @ApiForbiddenResponse({ description: 'Not a CUSTOMER' })
  @ApiConflictResponse({
    description: `SLOT_TAKEN, PENDING_LIMIT_REACHED (2 unpaid holds), ${NOT_BOOKABLE}`,
  })
  @ApiTooManyRequestsResponse({ description: 'More than 30 requests in 1 minute' })
  @ApiServiceUnavailableResponse({ description: 'DATABASE_UNAVAILABLE: overloaded, try again' })
  async create(
    @CurrentUser() user: User,
    @Body({
      schema: createBookingRequestSchema,
      pipes: [new ZodValidationPipe(createBookingRequestSchema)],
    })
    body: CreateBookingRequest,
  ): Promise<Booking> {
    return bookingSchema.parse(await this.bookings.create(user, body));
  }

  @Get('me/bookings')
  @ApiCookieAuth()
  @ApiOperation({ summary: 'My bookings' })
  @ApiQuery({
    name: 'tab',
    required: false,
    enum: ['UPCOMING', 'PLAYED', 'CANCELLED'],
    description: 'UPCOMING: next one first. Otherwise the latest play time first.',
  })
  @ApiQuery({ name: 'page', required: false, type: Number, description: 'From 1' })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: '1-50, default 20' })
  @ApiOkResponse({ standardSchema: myBookingsResponseSchema })
  @ApiUnauthorizedResponse({ description: 'UNAUTHORIZED: sign in first' })
  async listMine(
    @CurrentUser() user: User,
    @Query(new ZodValidationPipe(myBookingsQuerySchema)) query: MyBookingsQuery,
  ): Promise<MyBookingsResponse> {
    return myBookingsResponseSchema.parse(await this.bookings.listMine(user.id, query));
  }

  @Get('bookings/:id')
  @ApiCookieAuth()
  @ApiOperation({ summary: 'One of my bookings' })
  @ApiParam({ name: 'id', description: 'Booking id' })
  @ApiOkResponse({ standardSchema: bookingSchema })
  @ApiUnauthorizedResponse({ description: 'UNAUTHORIZED: sign in first' })
  @ApiNotFoundResponse({ description: 'No such booking of mine' })
  async detail(
    @CurrentUser() user: User,
    @Param(new ZodValidationPipe(idParamSchema)) { id }: { id: string },
  ): Promise<Booking> {
    return bookingSchema.parse(await this.bookings.detail(user.id, id));
  }

  @Post('bookings/:id/cancel')
  @Roles('CUSTOMER', 'OWNER')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Cancel a booking before it starts: my own, or one at my venue',
    description:
      'When the customer cancels, part of the paid deposit goes back: 100% from 24 hours before ' +
      'the start, 50% from 6 hours, otherwise nothing. When the owner cancels it is always 100%. ' +
      'The time of this request counts, and the answer has the final refundAmount in payments. ' +
      'Cancelling again returns the same booking. Owners also cancel walk-ins and blocks here.',
  })
  @ApiParam({ name: 'id', description: 'Booking id' })
  @ApiOkResponse({ standardSchema: bookingSchema })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR: the reason is too long' })
  @ApiUnauthorizedResponse({ description: 'UNAUTHORIZED: sign in first' })
  @ApiForbiddenResponse({ description: 'Neither CUSTOMER nor OWNER' })
  @ApiNotFoundResponse({ description: 'No such booking of mine or at my venues' })
  @ApiConflictResponse({
    description:
      'BOOKING_STARTED. INVALID_STATUS: the hold has expired, or an owner cancels a booking that ' +
      'the customer has not paid yet',
  })
  @ApiServiceUnavailableResponse({ description: 'DATABASE_UNAVAILABLE: overloaded, try again' })
  async cancel(
    @CurrentUser() user: User,
    @Param(new ZodValidationPipe(idParamSchema)) { id }: { id: string },
    @Body({
      schema: cancelBookingRequestSchema,
      pipes: [new ZodValidationPipe(cancelBookingRequestSchema)],
    })
    body: CancelBookingRequest,
  ): Promise<Booking> {
    return bookingSchema.parse(await this.bookings.cancel(user, id, body));
  }
}
