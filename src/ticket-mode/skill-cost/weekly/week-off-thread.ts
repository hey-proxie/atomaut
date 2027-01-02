/**
 * The skills' figures read on a thread of its own: the transcripts of a week are hundreds of files, read whole, which the board's thread must not stop for.
 */
import { join } from "node:path";
import { Worker } from "node:worker_threads";

import type { Week, WeekAsk } from "./week.types.ts";

/**
 * The figures for `ask`, worked out by `week-thread.ts`.
 * @param ask the transcripts folder, the time read from and what is kept
 */
export function skillWeekOffThread(ask: WeekAsk): Promise<Week> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(join(import.meta.dirname, "week-thread.ts"), { workerData: ask });
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", (code) => reject(new Error(`the thread ended with status ${code} and no answer`)));
  });
}
