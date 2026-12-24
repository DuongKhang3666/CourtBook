import {
  reportSummaryQuerySchema,
  reportSummaryResponseSchema,
  type ReportSummaryQuery,
  type ReportSummaryResponse,
  type User,
} from '@courtbook/shared';
import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { ReportsService } from './reports.service';

@ApiTags('owner')
@Roles('OWNER')
@Controller('owner/reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('summary')
  @ApiOperation({ summary: 'Revenue, bookings and occupancy of my venues' })
  @ApiQuery({ name: 'venueId', required: false, description: 'Without it: all my venues' })
  @ApiQuery({ name: 'from', description: 'YYYY-MM-DD, day of play in Vietnam' })
  @ApiQuery({ name: 'to', description: 'YYYY-MM-DD, included. At most 366 days' })
  @ApiOkResponse({ standardSchema: reportSummaryResponseSchema })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR: wrong or too long date range' })
  @ApiNotFoundResponse({ description: 'No such venue of mine' })
  async summary(
    @CurrentUser() user: User,
    @Query(new ZodValidationPipe(reportSummaryQuerySchema)) query: ReportSummaryQuery,
  ): Promise<ReportSummaryResponse> {
    return reportSummaryResponseSchema.parse(await this.reports.summary(user.id, query));
  }
}
