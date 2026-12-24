import {
  idParamSchema,
  ownerCourtSchema,
  replacePriceRulesRequestSchema,
  type OwnerCourt,
  type ReplacePriceRulesRequest,
  type User,
} from '@courtbook/shared';
import { Body, Controller, Param, Put } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { PriceRulesService } from './price-rules.service';

@ApiTags('owner')
@Roles('OWNER')
@Controller('owner/courts')
export class PriceRulesController {
  constructor(private readonly priceRules: PriceRulesService) {}

  @Put(':id/price-rules')
  @ApiOperation({ summary: 'Replace all price rules of a court' })
  @ApiParam({ name: 'id', description: 'Court id' })
  @ApiOkResponse({ standardSchema: ownerCourtSchema })
  @ApiBadRequestResponse({
    description: 'VALIDATION_ERROR: overlapping rules, or a price that is 0 or odd',
  })
  @ApiNotFoundResponse({ description: 'No such court of mine' })
  async replace(
    @CurrentUser() user: User,
    @Param(new ZodValidationPipe(idParamSchema)) { id }: { id: string },
    @Body({
      schema: replacePriceRulesRequestSchema,
      pipes: [new ZodValidationPipe(replacePriceRulesRequestSchema)],
    })
    body: ReplacePriceRulesRequest,
  ): Promise<OwnerCourt> {
    return ownerCourtSchema.parse(await this.priceRules.replace(user.id, id, body));
  }
}
