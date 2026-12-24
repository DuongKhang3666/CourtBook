import {
  availabilityQuerySchema,
  availabilityResponseSchema,
  idParamSchema,
  type AvailabilityQuery,
  type AvailabilityResponse,
} from '@courtbook/shared';
import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe';
import { Public } from '../auth/auth.decorators';
import { AvailabilityService } from './availability.service';

@ApiTags('venues')
@Public()
@Controller('venues')
export class AvailabilityController {
  constructor(private readonly availability: AvailabilityService) {}

  // Two path segments, so it never meets /venues/:slug or /venues/districts
  @Get(':id/availability')
  // After SLOT_TAKEN the page loads the grid again and must not get an old copy
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'The 30-minute cells of every active court on one day' })
  @ApiParam({ name: 'id', description: 'Venue id, not the slug' })
  @ApiQuery({
    name: 'date',
    description:
      'YYYY-MM-DD. On past days and days more than 14 days ahead every cell is UNAVAILABLE.',
  })
  @ApiOkResponse({ standardSchema: availabilityResponseSchema })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR: no date, or not a date' })
  @ApiNotFoundResponse({ description: 'Unknown, or not approved' })
  async day(
    @Param(new ZodValidationPipe(idParamSchema)) { id }: { id: string },
    @Query(new ZodValidationPipe(availabilityQuerySchema)) { date }: AvailabilityQuery,
  ): Promise<AvailabilityResponse> {
    return availabilityResponseSchema.parse(await this.availability.day(id, date));
  }
}
