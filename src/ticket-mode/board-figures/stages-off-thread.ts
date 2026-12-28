// @ts-check
/**
 * The retro's answer from the board's own files, read and worked out on a thread of its own (HEY-497): the record of runs and the logs are read whole and the figures computed from them, which the board's thread
 * must not stop for.
 */
import { join } from "node:path";
import { Worker } from "node:worker_threads";

import type { RetroAnswer } from "../retro-figures/figures.types.ts";
import type { StagesAsk } from "./flow-figures.types.ts";

/**
 * The answer for `ask`, worked out by `stages-thread.ts`.
 * @param ask the state directory, the repositories and the period
 */
export function ownAnswerOffThread(ask: StagesAsk): Promise<RetroAnswer> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(join(import.meta.dirname, "stages-thread.ts"), { workerData: ask });
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", (code) => reject(new Error(`the thread ended with status ${code} and no answer`)));
  });
}
