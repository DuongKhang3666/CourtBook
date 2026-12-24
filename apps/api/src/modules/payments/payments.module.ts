import { Module } from '@nestjs/common';
import { IpnService } from './ipn.service';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';

@Module({
  controllers: [PaymentsController],
  providers: [PaymentsService, IpnService],
})
export class PaymentsModule {}
