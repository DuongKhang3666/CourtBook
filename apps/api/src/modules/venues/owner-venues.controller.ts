import {
  createVenueRequestSchema,
  idParamSchema,
  ownerVenueListResponseSchema,
  ownerVenueSchema,
  updateVenueRequestSchema,
  type CreateVenueRequest,
  type OwnerVenue,
  type OwnerVenueListResponse,
  type UpdateVenueRequest,
  type User,
} from '@courtbook/shared';
import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { OwnerVenuesService } from './owner-venues.service';

@ApiTags('owner')
@Roles('OWNER')
@Controller('owner/venues')
export class OwnerVenuesController {
  constructor(private readonly venues: OwnerVenuesService) {}

  @Get()
  @ApiOperation({ summary: 'My venues, in every status' })
  @ApiOkResponse({ standardSchema: ownerVenueListResponseSchema })
  async list(@CurrentUser() user: User): Promise<OwnerVenueListResponse> {
    return ownerVenueListResponseSchema.parse(await this.venues.list(user.id));
  }

  @Get(':id')
  @ApiOperation({ summary: 'One of my venues with all courts and prices' })
  @ApiParam({ name: 'id', description: 'Venue id' })
  @ApiOkResponse({ standardSchema: ownerVenueSchema })
  @ApiNotFoundResponse({ description: 'No such venue of mine' })
  async detail(
    @CurrentUser() user: User,
    @Param(new ZodValidationPipe(idParamSchema)) { id }: { id: string },
  ): Promise<OwnerVenue> {
    return ownerVenueSchema.parse(await this.venues.detail(user.id, id));
  }

  @Post()
  @ApiOperation({ summary: 'Create a venue. An admin has to approve it' })
  @ApiCreatedResponse({ standardSchema: ownerVenueSchema })
  async create(
    @CurrentUser() user: User,
    @Body({
      schema: createVenueRequestSchema,
      pipes: [new ZodValidationPipe(createVenueRequestSchema)],
    })
    body: CreateVenueRequest,
  ): Promise<OwnerVenue> {
    return ownerVenueSchema.parse(await this.venues.create(user.id, body));
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Change one of my venues',
    description: 'A REJECTED venue goes back to PENDING_APPROVAL, unless the body is empty.',
  })
  @ApiParam({ name: 'id', description: 'Venue id' })
  @ApiOkResponse({ standardSchema: ownerVenueSchema })
  @ApiNotFoundResponse({ description: 'No such venue of mine' })
  async update(
    @CurrentUser() user: User,
    @Param(new ZodValidationPipe(idParamSchema)) { id }: { id: string },
    @Body({
      schema: updateVenueRequestSchema,
      pipes: [new ZodValidationPipe(updateVenueRequestSchema)],
    })
    body: UpdateVenueRequest,
  ): Promise<OwnerVenue> {
    return ownerVenueSchema.parse(await this.venues.update(user.id, id, body));
  }
}
