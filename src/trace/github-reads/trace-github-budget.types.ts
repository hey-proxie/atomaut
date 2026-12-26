/**
 * The types of `trace-github-budget.test.ts`: the pull request and issue records a fake GitHub serves, and the fake readers' inputs and counts.
 */

/** A pull request as the API returns it, in the fixtures. */
export type PullItem = { number: number; created_at: string; updated_at: string; merged_at: string | null; body: string; };

/** An open issue as the API returns it, in the fixtures. */
export type OpenItem = { number: number; pull_request?: object; };

/** The answers a fake `gh api` serves: pull requests by number, and timelines by issue number. */
export type FakeGhTables = { pulls: Record<string, unknown>; timelines: Record<string, unknown[]>; };

/** The merged pull requests and the open issues a fake listing serves. */
export type ListingTables = { merged?: PullItem[]; open?: OpenItem[]; };

/** The options of a merged pull request in the fixture: its body, when it merged, and when it was last updated. */
export type MergedItemOptions = { body?: string; mergedAt?: string; updatedAt?: string; };

/** The options of a closed pull request in the fixture: its repository, number, the row it closes and when it merged. */
export type PullRecordOptions = { repo: string; number: number; row: number; mergedAt: string; };

/** The rate-limit pool a reply names: the calls it has left, and the pool they come from. */
export type RatePool = { remaining: number; resource: string; };

/** The options of a metered fake: the calls left before its first reply, and the pool it names. */
export type MeteredFakeOptions = { start: number; resource?: string; };

/** The calls a metered fake has seen, and the rate-limit pool of its last reply. */
export type MeteredFakeCounts = { made: number; rate: RatePool | null; };

/** The options of a flaky fake: the rate-limit pool its replies report. */
export type FlakyFakeOptions = { rate?: RatePool; };

/** The calls a flaky fake has seen, and the rate-limit pool it reports. */
export type FlakyFakeCounts = { made: number; rate: RatePool; };

/** The error code of a failed call, as `gh` records it on the error's cause. */
export type CodedError = { code: string; };

/** A rate-limit pool a reply may or may not name: the calls left and the pool, which may be absent. */
export type UnnamedPool = { remaining: number; resource: string | null; } | null;
