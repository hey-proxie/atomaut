// @ts-check
/**
 * What a test run is booked at by how many workers it starts: a base and so much a worker (HEY-560, `docs/adr/0035-a-lease-is-booked-at-its-peak-and-capped-by-its-name.md`). PURE.
 *
 * MOST OF SUCH A COMMAND'S PEAK IS NOT ITS WORKERS: `check:changed` holds its peak in lint and typecheck, so booking each worker at what one job of it took books the whole command once a worker.
 *
 * A BOOKING IS LOWERED ONLY BY WHAT RUNS OF THAT SIZE WERE MEASURED TO USE: a peak made with more workers counts as it is, and one made with fewer has {@link ADDED_WORKER_BYTES} added for each more. The slope is fixed, not learnt: two runs with the same number of workers differ more than runs with different numbers, since each checks another change.
 *
 * NOTHING IS ADDED ONCE {@link BOOKED_FROM} RUNS OF THE SIZE WERE MEASURED (HEY-615): what they used says what the workers take, and a peak made with fewer still counts as it is.
 */
import { BYTES_PER_GB } from "../budget.ts";
import type { Ask } from "../index.types.ts";
import type { MeasuredPeak, WorkerSizing } from "./booking.types.ts";

/** What each worker more is booked: of 974 tests of this repository, 1, 4 and 8 workers peaked at 513, 715 and 1032 MiB, under 0.1 GiB for each (HEY-552). */
export const ADDED_WORKER_BYTES = BYTES_PER_GB / 4;

/** The least such a run is booked: its limit is its booking, and a history of runs that ended at once must not stop the next one as it starts. */
const LEAST_BYTES = 2 * BYTES_PER_GB;

/** The least peaks, each saying how many jobs made it, for a booking to be lowered. */
export const BOOKED_FROM = 3;

/** The least a peak is to say anything of a run of its size: under it are runs that ended at once. */
const COUNTED_BYTES = BYTES_PER_GB;

/** Whether `ask` is of a test run that the board sizes: a `wide` one that names no `memoryBytes`, and is neither `single` nor `elastic`. PURE. */
export const isSizedByWorkers = ({ wide, memoryBytes, single, elastic }: Ask): boolean => wide === true && memoryBytes === undefined && single !== true && elastic !== true;

/** The least bytes `ask` names, for one the board sizes by its workers; 0 for any other. PURE. */
export const leastBytesOf = (ask: Ask): number => (isSizedByWorkers(ask) ? (ask.leastBytes ?? 0) : 0);

/** What `workers` workers of a command are booked by the `kept` peaks of it, of which there is one at least: the largest over them of the peak with the `margin`, and what each worker it had fewer adds while under {@link BOOKED_FROM} of them had `workers` or more and took {@link COUNTED_BYTES}, never under {@link LEAST_BYTES} nor under the `leastBytes` its ask names. PURE. */
export function workerBytes(kept: readonly MeasuredPeak[], { workers, margin, leastBytes = 0 }: WorkerSizing): number {
  const ofSize = kept.filter(({ memoryBytes, jobs }) => jobs >= workers && memoryBytes >= COUNTED_BYTES);
  const addedBytes = ofSize.length < BOOKED_FROM ? ADDED_WORKER_BYTES : 0;
  const figures = kept.map(({ memoryBytes, jobs }) => memoryBytes * margin + Math.max(0, workers - jobs) * addedBytes);
  const largest = Math.ceil(Math.max(...figures));
  return Math.max(LEAST_BYTES, leastBytes, largest);
}
