import {
  createCourtRequestSchema,
  idParamSchema,
  ownerCourtSchema,
  updateCourtRequestSchema,
  type CreateCourtRequest,
  type OwnerCourt,
  type UpdateCourtRequest,
  type User,
} from '@courtbook/shared';
import { Body, Controller, Param, Patch, Post } from '@nestjs/common';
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
import { OwnerCourtsService } from './owner-courts.service';

@ApiTags('owner')
@Roles('OWNER')
@Controller('owner')
export class OwnerCourtsController {
  constructor(private readonly courts: OwnerCourtsService) {}

  @Post('venues/:id/courts')
  @ApiOperation({ summary: 'Add a court to one of my venues' })
  @ApiParam({ name: 'id', description: 'Venue id' })
  @ApiCreatedResponse({ standardSchema: ownerCourtSchema })
  @ApiNotFoundResponse({ description: 'No such venue of mine' })
  async create(
    @CurrentUser() user: User,
    @Param(new ZodValidationPipe(idParamSchema)) { id }: { id: string },
    @Body({
      schema: createCourtRequestSchema,
      pipes: [new ZodValidationPipe(createCourtRequestSchema)],
    })
    body: CreateCourtRequest,
  ): Promise<OwnerCourt> {
    return ownerCourtSchema.parse(await this.courts.create(user.id, id, body));
  }

  @Patch('courts/:id')
  @ApiOperation({ summary: 'Rename a court, change its sport or switch it off' })
  @ApiParam({ name: 'id', description: 'Court id' })
  @ApiOkResponse({ standardSchema: ownerCourtSchema })
  @ApiNotFoundResponse({ description: 'No such court of mine' })
  async update(
    @CurrentUser() user: User,
    @Param(new ZodValidationPipe(idParamSchema)) { id }: { id: string },
    @Body({
      schema: updateCourtRequestSchema,
      pipes: [new ZodValidationPipe(updateCourtRequestSchema)],
    })
    body: UpdateCourtRequest,
  ): Promise<OwnerCourt> {
    return ownerCourtSchema.parse(await this.courts.update(user.id, id, body));
  }
}
