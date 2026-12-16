// @ts-check
/**
 * module: how the board's readings are ranked and said (HEY-28): the nearest-rank percentile, a count with its noun, and a time of day. PURE, with no import, so whatever reads a reading can take it.
 */
/** The nearest rank of `share` (0.99 is the p99) in `durations`, which holds at least one: the smallest with that share of them at or below it. PURE. */
export const nearestRank = (durations: readonly number[], share: number): number => [...durations].sort((a, b) => a - b)[Math.ceil(durations.length * share) - 1];

/** The time of day of `at`, to the minute, in UTC. PURE. */
export const clock = (at: number): string => `${new Date(at).toISOString().slice(11, 16)}Z`;

/** `count` of `one`, in the plural unless it is one. PURE. */
export const counted = (count: number, one: string): string => `${count} ${one}${count === 1 ? "" : "s"}`;
