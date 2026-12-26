/** A count of events over a rolling window of time. */
export type RollingCount = Readonly<{
  /** Counts `times` events now. */
  add: (times?: number) => void;
  /** The events counted within the window. */
  total: () => number;
}>;

/** The buckets of a rolling count and the time they were read at. */
export type BucketsAt = { buckets: Map<number, number>; windowMs: number; at: number; };

/** Reads the time in ms since the epoch. */
export type ReadTime = () => number;

/** A bucket of a rolling count, with the times counted in it. */
export type CountedBucket = { times: number; };
