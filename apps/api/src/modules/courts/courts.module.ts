import { Module } from '@nestjs/common';
import { OwnerCourtsController } from './owner-courts.controller';
import { OwnerCourtsService } from './owner-courts.service';

@Module({
  controllers: [OwnerCourtsController],
  providers: [OwnerCourtsService],
})
export class CourtsModule {}
