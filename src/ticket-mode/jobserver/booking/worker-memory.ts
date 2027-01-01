// @ts-check
/**
 * What a test run is booked at by how many workers it starts: a base and so much a worker (HEY-560, `docs/adr/0035-a-lease-is-booked-at-its-peak-and-capped-by-its-name.md`). PURE.
 *
 * MOST OF SUCH A COMMAND'S PEAK IS NOT ITS WORKERS: `check:changed` holds its peak in lint and typecheck, so booking each worker at what one job of it took books the whole command once a worker.
 *
 * A BOOKING IS LOWERED ONLY BY WHAT RUNS OF THAT SIZE WERE MEASURED TO USE: a peak made with more workers counts as it is, and one made with fewer has {@link ADDED_WORKER_BYTES} added for each more. The slope is fixed, not learnt: two runs with the same number of workers differ more than runs with different numbers, since each checks another change.
 *
 * THE LIMIT IS THE WORST OF THOSE PEAKS AND THE BOOKING THE TYPICAL ONE (HEY-658): {@link workerBytes} is the first and {@link typicalWorkerBytes} the second, whose difference the desk holds for the run to grow back.
 *
 * NOTHING IS ADDED ONCE {@link BOOKED_FROM} RUNS OF THE SIZE WERE MEASURED (HEY-615): what they used says what the workers take, and a peak made with fewer still counts as it is.
 */
import { BYTES_PER_GB } from "../budget.ts";
import type { Ask } from "../index.types.ts";
import type { MeasuredPeak, PeakFigure, WorkerSizing } from "./booking.types.ts";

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

/** What such a run is booked when its limit is {@link workerBytes} of the `kept` peaks and the `sizing`: the median of the same figure over those that took {@link COUNTED_BYTES}, never under {@link LEAST_BYTES} nor over the limit, which alone the `leastBytes` bounds; with fewer than {@link BOOKED_FROM} such peaks, the limit. PURE. */
export function typicalWorkerBytes(kept: readonly MeasuredPeak[], sizing: WorkerSizing): number {
  const limit = workerBytes(kept, sizing);
  const counted = kept.filter(({ memoryBytes }) => memoryBytes >= COUNTED_BYTES);
  if (counted.length < BOOKED_FROM) return limit;
  const figures = counted.map(figureOf(kept, sizing));
  const typical = Math.ceil(median(figures));
  return Math.min(limit, Math.max(LEAST_BYTES, typical));
}

/** What `workers` workers of a command are allowed by the `kept` peaks of it, of which there is one at least: the largest over them of the peak with the `margin` of the `sizing`, and what each worker it had fewer adds while under {@link BOOKED_FROM} of them had `workers` or more and took {@link COUNTED_BYTES}, never under {@link LEAST_BYTES} nor under the `leastBytes` its ask names. PURE. */
export function workerBytes(kept: readonly MeasuredPeak[], sizing: WorkerSizing): number {
  const figures = kept.map(figureOf(kept, sizing));
  return Math.max(LEAST_BYTES, sizing.leastBytes ?? 0, Math.ceil(Math.max(...figures)));
}

/** What one peak says `workers` workers take: it with the `margin`, and what each worker it lacked adds while under {@link BOOKED_FROM} of the `kept` ones were of that size. PURE. */
function figureOf(kept: readonly MeasuredPeak[], { workers, margin }: WorkerSizing): PeakFigure {
  const ofSize = kept.filter(({ memoryBytes, jobs }) => jobs >= workers && memoryBytes >= COUNTED_BYTES);
  const addedBytes = ofSize.length < BOOKED_FROM ? ADDED_WORKER_BYTES : 0;
  return ({ memoryBytes, jobs }) => memoryBytes * margin + Math.max(0, workers - jobs) * addedBytes;
}

/** The middle of `figures`, of which there is one at least; of an even count, halfway between the two middle ones. PURE. */
function median(figures: readonly number[]): number {
  const sorted = figures.toSorted((a, b) => a - b);
  const upper = Math.floor(sorted.length / 2);
  const lower = Math.ceil(sorted.length / 2) - 1;
  return (sorted[lower] + sorted[upper]) / 2;
}
