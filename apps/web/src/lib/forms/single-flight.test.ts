import { createSingleFlight } from './single-flight';

it('ignores a second call while the first is running, then accepts calls again', async () => {
  const run = createSingleFlight();
  let finish = () => {};
  const task = jest.fn(() => new Promise<void>((done) => (finish = done)));

  const first = run(task);
  await run(task);
  expect(task).toHaveBeenCalledTimes(1);

  finish();
  await first;
  void run(task);
  expect(task).toHaveBeenCalledTimes(2);
});

it('accepts calls again after a task failed', async () => {
  const run = createSingleFlight();
  await expect(run(() => Promise.reject(new Error('no')))).rejects.toThrow('no');
  const task = jest.fn(async () => {});
  await run(task);
  expect(task).toHaveBeenCalled();
});
