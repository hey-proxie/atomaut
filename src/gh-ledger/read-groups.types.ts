/** What the cache said about one read: a hit, or a miss and the `why` `read_cache_fresh` gave. */
export type Verdict = { outcome: "hit" | "miss"; why: string; argv: string; repository: string };

/** One read line of the ledger, keyed by its caller, command, repository and arguments' digest. */
export type ReadLine = { key: string; caller: string; command: string; repository: string; digest: string; resource: string; time: string; outcome: "hit" | "miss" | "unknown"; why: string };

/** One group of reads: the same question asked again by the same caller, with its calls, hits, unknown verdicts and misses by `why`. */
export type ReadGroup = { caller: string; command: string; repository: string; digest: string; calls: number; hits: number; unknown: number; misses: Record<string, number>; };

/** The grouped reads of a window: its span, its totals, the busiest groups, and the calls the cache did not look at. */
export type ReadReport = { from: string; to: string; groups: ReadGroup[]; calls: number; hits: number; misses: number; unknown: number; uncached: number; };

/** The options of `readGroups`: which account and pool to keep, and how many groups to return. */
export type ReadGroupsOptions = { account?: string; resource?: string; limit?: number; };

/** A total taken over one group of reads. */
export type GroupCount = (group: ReadGroup) => number;

/** The fields a test's hand-made read line may replace: the pool, command, caller, time and cost. */
export type ReadLineOverrides = { resource?: string; command?: string; caller?: string; time?: string; cost?: number | "" };
