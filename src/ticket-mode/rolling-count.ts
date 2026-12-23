// @ts-check

/** How long one bucket covers, in ms. A minute a bucket keeps an hour to at most 61 numbers however many events it holds. */
export const BUCKET_MS = 60_000;

export type RollingCount = Readonly<{
  /** Counts `times` events now. */
  add: (times?: number) => void;
  /** The events counted within the window. */
  total: () => number;
}>;

/**
 * A count over the last `windowMs` as `now` says, in ms since the epoch. Each event is counted in the bucket of its minute, and a bucket is dropped once its whole minute is older than the window, so the count can run up to a minute long.
 */
export function rollingCount(windowMs: number, now: () => number = Date.now): RollingCount {
  const buckets = new Map<number, number>();
  return {
    add: (times = 1) => addEvents({ buckets, windowMs, at: now(), times }),
    total: () => totalAt({ buckets, windowMs, at: now() }),
  };
}

type BucketsAt = { buckets: Map<number, number>; windowMs: number; at: number; };

function addEvents({ buckets, windowMs, at, times }: BucketsAt & { times: number; }): void {
  const start = Math.floor(at / BUCKET_MS) * BUCKET_MS;
  buckets.set(start, (buckets.get(start) ?? 0) + times);
  pruneBuckets(buckets, windowMs, at);
}

function totalAt({ buckets, windowMs, at }: BucketsAt): number {
  pruneBuckets(buckets, windowMs, at);
  let sum = 0;
  for (const count of buckets.values()) sum += count;
  return sum;
}

function pruneBuckets(buckets: Map<number, number>, windowMs: number, at: number): void {
  for (const start of buckets.keys()) if (start + BUCKET_MS <= at - windowMs) buckets.delete(start);
}
