import { Module } from '@nestjs/common';
import { BookingStatusJob } from './booking-status.job';
import { BookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';
import { OwnerBookingsController } from './owner-bookings.controller';
import { OwnerBookingsService } from './owner-bookings.service';

@Module({
  controllers: [BookingsController, OwnerBookingsController],
  providers: [BookingsService, OwnerBookingsService, BookingStatusJob],
})
export class BookingsModule {}
