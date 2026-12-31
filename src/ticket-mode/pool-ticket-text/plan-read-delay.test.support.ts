/** A plan read that takes long, for HEY-631's tests: the file is a FIFO, so the read really waits in the system until another thread opens it to write, whichever function reads. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { Worker } from "node:worker_threads";

import type { Act, Try } from "./plan-files.e2e.types.ts";

export const DELAY_MS = 3000;
const LIMIT_MS = 100;
const TRIES = 3;

/** Writes the text into the FIFO after the delay, once for each time it is opened to read; it never blocks on an open, so it can be ended. */
const WRITER = `const { workerData } = require("node:worker_threads");
const fs = require("node:fs");
setTimeout(() => setInterval(() => {
  let handle;
  try { handle = fs.openSync(workerData.path, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK); } catch { return; }
  fs.writeSync(handle, workerData.text);
  fs.closeSync(handle);
}, 50), workerData.delay);`;

/** Makes `path` a file whose read takes {@link DELAY_MS} and answers `text`; the returned worker is ended by the caller. */
export function slowPlanFile(path: string, text: string): Worker {
  execFileSync("mkfifo", [path]);
  return new Worker(WRITER, { eval: true, workerData: { path, text, delay: DELAY_MS } });
}

/** The longest gap a 20 ms timer of this thread had while `act` ran. */
export async function longestGap(act: Act): Promise<number> {
  const seen = [performance.now()];
  const note = (): void => { seen.push(performance.now()); };
  const timer = setInterval(note, 20);
  await act();
  clearInterval(timer);
  note();
  return Math.max(...seen.slice(1).map((at, index) => at - seen[index]));
}

/**
 * The best of at most {@link TRIES} tries of `attemptOnce` is under the limit, so a loaded machine does not fail it; a synchronous read holds the thread for {@link DELAY_MS} every time. `warm` reads an ordinary plan first, so what is
 * loaded once is not counted.
 * @param warm the same call on a plan that reads at once
 * @param attemptOnce one try
 */
export async function assertThreadAnswers(warm: Act, attemptOnce: Try): Promise<void> {
  await warm();
  let best = Infinity;
  for (let tried = 0; tried < TRIES && best >= LIMIT_MS; tried += 1) best = Math.min(best, await attemptOnce());
  assert.ok(best < LIMIT_MS, `the timer had a gap of ${Math.round(best)} ms`);
}
