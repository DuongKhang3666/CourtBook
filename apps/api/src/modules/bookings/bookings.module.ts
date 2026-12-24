import { Module } from '@nestjs/common';
import { BookingStatusJob } from './booking-status.job';
import { BookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';

@Module({
  controllers: [BookingsController],
  providers: [BookingsService, BookingStatusJob],
})
export class BookingsModule {}
