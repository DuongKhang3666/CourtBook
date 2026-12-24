import { Module } from '@nestjs/common';
import { OwnerVenuesController } from './owner-venues.controller';
import { OwnerVenuesService } from './owner-venues.service';

@Module({
  controllers: [OwnerVenuesController],
  providers: [OwnerVenuesService],
})
export class VenuesModule {}
