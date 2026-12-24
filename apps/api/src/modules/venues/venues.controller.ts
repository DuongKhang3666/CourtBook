import {
  districtListResponseSchema,
  venueDetailSchema,
  venueListQuerySchema,
  venueListResponseSchema,
  venueSlugParamSchema,
  type DistrictListResponse,
  type VenueDetail,
  type VenueListQuery,
  type VenueListResponse,
} from '@courtbook/shared';
import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe';
import { Public } from '../auth/auth.decorators';
import { VenuesService } from './venues.service';

@ApiTags('venues')
@Public()
@Controller('venues')
export class VenuesController {
  constructor(private readonly venues: VenuesService) {}

  @Get()
  @ApiOperation({ summary: 'Search venues' })
  @ApiQuery({ name: 'q', required: false, description: 'Part of the name, marks optional' })
  @ApiQuery({ name: 'district', required: false })
  @ApiQuery({ name: 'sport', required: false, enum: ['BADMINTON', 'PICKLEBALL'] })
  @ApiQuery({
    name: 'date',
    required: false,
    description:
      'YYYY-MM-DD. Keeps venues with a free hour that day and fills nextSlots. ' +
      'Empty for past days and days more than 14 days ahead.',
  })
  @ApiQuery({ name: 'page', required: false, type: Number, description: 'From 1' })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: '1-50, default 20' })
  @ApiOkResponse({ standardSchema: venueListResponseSchema })
  async list(
    @Query(new ZodValidationPipe(venueListQuerySchema)) query: VenueListQuery,
  ): Promise<VenueListResponse> {
    return venueListResponseSchema.parse(await this.venues.list(query));
  }

  // Must stay above ':slug', which would match "districts" too
  @Get('districts')
  @ApiOperation({ summary: 'Districts that have an active venue' })
  @ApiOkResponse({ standardSchema: districtListResponseSchema })
  async districts(): Promise<DistrictListResponse> {
    return districtListResponseSchema.parse(await this.venues.districts());
  }

  @Get(':slug')
  @ApiOperation({ summary: 'One venue with its active courts' })
  @ApiOkResponse({ standardSchema: venueDetailSchema })
  @ApiNotFoundResponse({ description: 'Unknown, or not approved' })
  async detail(
    @Param(new ZodValidationPipe(venueSlugParamSchema)) { slug }: { slug: string },
  ): Promise<VenueDetail> {
    return venueDetailSchema.parse(await this.venues.detail(slug));
  }
}
