// One run per folder. Ports are free for everyone, but two runs in one folder would still share
// `.next`: the second build writes another API address into the files that the first one serves.
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

// Not inside coverage/e2e: Playwright empties that folder when a run starts
const lockFile = resolve(__dirname, '../coverage/e2e.lock');

function isAlive(pid: number) {
  try {
    process.kill(pid, 0); // signal 0 only asks whether the process exists
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Throws when another run is using this folder. The lock goes away when this process ends. */
export function claimFolder() {
  // Test processes load the config too: the run already holds the lock for them
  if (process.env.E2E_LOCKED) return;
  mkdirSync(dirname(lockFile), { recursive: true });
  const claim = () => writeFileSync(lockFile, String(process.pid), { flag: 'wx' });
  try {
    claim();
  } catch {
    const holder = Number(readFileSync(lockFile, 'utf8'));
    // An empty file is a run that is just writing it
    if (!holder || isAlive(holder)) {
      throw new Error(
        `Another E2E run is using this folder (process ${holder || 'starting'}). Both would build ` +
          `into the same .next. Wait for it, or run from another worktree. No such run? Delete ${lockFile}`,
      );
    }
    unlinkSync(lockFile); // left behind by a run that was killed
    claim();
  }
  process.env.E2E_LOCKED = '1';
  process.on('exit', () => unlinkSync(lockFile));
}
