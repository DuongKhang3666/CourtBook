import { Module } from '@nestjs/common';
import { OwnerVenuesController } from './owner-venues.controller';
import { OwnerVenuesService } from './owner-venues.service';
import { VenuesController } from './venues.controller';
import { VenuesService } from './venues.service';

@Module({
  controllers: [VenuesController, OwnerVenuesController],
  providers: [VenuesService, OwnerVenuesService],
})
export class VenuesModule {}
