import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '../../generated/prisma/client';
import { ENV, type Env } from '../config/env';
import { createAdapter } from './create-adapter';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(@Inject(ENV) env: Env) {
    // The timeout makes requests fail quickly instead of hanging when the database is unreachable
    super({ adapter: createAdapter(env.DATABASE_URL, 5000) });
  }

  // Connections are opened on first use, so the API can start and report health without a database
  async onModuleDestroy() {
    await this.$disconnect();
  }
}
