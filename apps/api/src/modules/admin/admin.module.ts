import { Module } from '@nestjs/common';
import { AdminVenuesController } from './admin-venues.controller';
import { AdminVenuesService } from './admin-venues.service';

@Module({
  controllers: [AdminVenuesController],
  providers: [AdminVenuesService],
})
export class AdminModule {}
