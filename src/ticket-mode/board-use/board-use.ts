// @ts-check
/**
 * What the board's own process uses and starts (HEY-677), measured from the start of `ticket:serve` and sent with its figures: its threads' processor time, its main thread's garbage collection, and its programs.
 * Nothing is measured in a command or a test that does not start it.
 */
import { PerformanceObserver } from "node:perf_hooks";

import type { BoardUseReading, Collect, Collection, Measuring, Repeat, ThreadSeams } from "./board-use.types.ts";
import { collectionTimes } from "./gc-time.ts";
import { countProgramsOfThisThread, programStarts } from "./program-count.ts";
import { liveThreadSeams, threadTimes } from "./thread-time.ts";

/** How often the threads are read, so that little of a short-lived one is missed. */
const LOOK_MS = 5000;

const collecting = collectionTimes();
const measuring: Measuring = { threads: null };

/**
 * Start measuring. Made once.
 * @param seams what the threads are read through
 * @param repeat runs the next reading again and again
 */
export function startBoardUse(seams: ThreadSeams = liveThreadSeams(), repeat: Repeat = unrefInterval): void {
  countProgramsOfThisThread();
  observeCollections();
  const measured = threadTimes(seams);
  measuring.threads = measured;
  void measured.look();
  repeat(() => void measured.look(), LOOK_MS);
}

function unrefInterval(run: Collect, ms: number): void {
  setInterval(run, ms).unref();
}

/** What has been measured, or null where nothing is. */
export const boardUse = (): BoardUseReading | null =>
  measuring.threads === null ? null : { threads: measuring.threads.seconds(), gc: collecting.seconds(), programs: programStarts() };

function observeCollections(): void {
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) collecting.add(entry as unknown as Collection);
  }).observe({ entryTypes: ["gc"] });
}
