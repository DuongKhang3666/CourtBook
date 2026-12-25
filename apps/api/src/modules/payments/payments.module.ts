import { Module } from '@nestjs/common';
import { IpnService } from './ipn.service';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { RefundsController } from './refunds.controller';
import { RefundsService } from './refunds.service';

@Module({
  controllers: [PaymentsController, RefundsController],
  providers: [PaymentsService, IpnService, RefundsService],
})
export class PaymentsModule {}
