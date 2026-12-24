import { ScheduleModule } from '@nestjs/schedule';
import { ENV, type Env } from '../config/env';

/** Enables `@Cron`, `@Interval` and `@Timeout`. Tests turn them off and call the method directly. */
export const SchedulerModule = ScheduleModule.forRootAsync({
  inject: [ENV],
  useFactory: (env: Env) => ({
    cronJobs: env.SCHEDULER_ENABLED,
    intervals: env.SCHEDULER_ENABLED,
    timeouts: env.SCHEDULER_ENABLED,
  }),
});
