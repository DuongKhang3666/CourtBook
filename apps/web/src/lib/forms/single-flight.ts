import { useState } from 'react';

/**
 * Runs a task unless one is still running. A button locks only with the next render, so a second
 * click or Enter can arrive before that and send the same thing twice.
 */
export function createSingleFlight() {
  let busy = false;
  return async (task: () => Promise<unknown>) => {
    if (busy) return;
    busy = true;
    try {
      await task();
    } finally {
      busy = false;
    }
  };
}

export const useSingleFlight = () => useState(createSingleFlight)[0];
