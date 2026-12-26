/** Each read's durations in ms, by path. */
export type ReadDurations = Readonly<Record<string, readonly number[]>>;

/**
 * One minute of the request thread: when it ended (ms since the epoch), its loop's p99 over it, the runs live at its end, and each duration in ms of the page reads it answered itself (`reads`) and of those it
 * forwarded to the board thread (`forwarded`), by path. `boardHourP99Ms` is the board thread's p99 over its last hour as this thread last heard it, null when it had heard none. `own` is the board's own time of each
 * read in `reads`, and `trackerWaits` each wait on the tracker above zero. A minute written before HEY-42 has neither `boardHourP99Ms` nor `forwarded`, and one written before HEY-402 neither of the last two.
 */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- request-thread.ts:92 writes null when the board heard no figure (loop-minutes.ts:84 writes it on every minute), while a minute written before HEY-42 leaves it out, as the lines loop-minutes.test.ts:74 reads do
export type LoopMinute = Readonly<{ at: number; p99Ms: number; live: number; reads: ReadDurations; boardHourP99Ms?: number | null; forwarded?: ReadDurations;
  own?: ReadDurations; trackerWaits?: ReadDurations }>;
