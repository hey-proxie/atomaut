/**
 * How long the update check waits for each thing it looks for, and the two sleeps it waits with.
 */

export const SECOND_MS = 1000;

export const BUILD_MS = 8 * SECOND_MS;

export const SLOW_DOWN_MS = 70 * SECOND_MS;

export const QUICK_DOWN_MS = 8 * SECOND_MS;

export const WAIT_MS = 30 * SECOND_MS;

export const RELOAD_MS = 15 * SECOND_MS;

export const DRAIN_WAIT_MS = 150 * SECOND_MS;

export const sleep = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });

export const sleepSync = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
