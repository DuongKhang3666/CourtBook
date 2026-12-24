import { Module } from '@nestjs/common';
import { EnvModule } from './common/config/env.module';
import { HealthModule } from './common/health/health.module';
import { RateLimitModule } from './common/http/rate-limit';
import { PrismaModule } from './common/prisma/prisma.module';
import { SchedulerModule } from './common/schedule/schedule';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { VenuesModule } from './modules/venues/venues.module';
import { CourtsModule } from './modules/courts/courts.module';
import { PricingModule } from './modules/pricing/pricing.module';
import { AvailabilityModule } from './modules/availability/availability.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { ReportsModule } from './modules/reports/reports.module';
import { AdminModule } from './modules/admin/admin.module';

@Module({
  imports: [
    // Shared infrastructure (global)
    EnvModule,
    PrismaModule,
    HealthModule,
    RateLimitModule,
    SchedulerModule,
    // Features
    AuthModule,
    UsersModule,
    VenuesModule,
    CourtsModule,
    PricingModule,
    AvailabilityModule,
    BookingsModule,
    PaymentsModule,
    ReportsModule,
    AdminModule,
  ],
})
export class AppModule {}
