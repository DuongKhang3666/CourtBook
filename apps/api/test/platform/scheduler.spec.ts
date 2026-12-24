import { Injectable } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { setTimeout as sleep } from 'node:timers/promises';
import { createTestApp } from '../helpers/app';

@Injectable()
class ProbeJob {
  runs = 0;

  @Interval(10)
  run() {
    this.runs++;
  }
}

async function countRuns(env?: Record<string, string>) {
  const app = await createTestApp('postgresql://user:pass@localhost:1/unused', {
    env,
    providers: [ProbeJob],
  });
  await sleep(100);
  const { runs } = app.get(ProbeJob);
  await app.close();
  return runs;
}

describe('scheduled jobs', () => {
  it('do not run in tests', async () => {
    expect(await countRuns()).toBe(0);
  });

  it('run when the scheduler is enabled', async () => {
    expect(await countRuns({ SCHEDULER_ENABLED: 'true' })).toBeGreaterThan(0);
  });
});
