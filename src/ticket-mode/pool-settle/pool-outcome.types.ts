import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { BaseMergeStep } from "../queue/run-log.types.ts";

/** What the board did about a pull request that conflicts with its base or is behind it, at one head: the step it took, the files of a conflict, and the reason a refusal gave. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the board's listing of a conflict gives null for files and baseSha when it could not read them (pool-base-merge.ts:450, :453), while the steps that list nothing leave both out (remember's other steps in pool-base-merge.ts:241 and :284); conflictOnlyOf in feedback-rounds.ts:159 writes both into the queue file as they are
export type BaseMerge = Readonly<{ head: string; step: BaseMergeStep | "listing" | "refused"; files?: readonly string[] | null; baseSha?: string | null; reason?: string; at?: number }>;

/** What the board has done about each pull request's base, by the pull request's address. */
export type BaseMerges = ReadonlyMap<string, BaseMerge>;

/** A worker's reason for its outcome, with the evidence it lists. */
export type WorkerResult = Readonly<{ reason: string; evidence: readonly string[] }>;

/** A pull request's address with the feedback read on it. */
export type PullRead = Readonly<{ url: string; read: PullFeedback }>;

/** The options of reading a worker's outcome file: whether the run is a talk session. */
export type OutcomeReadOptions = Readonly<{ talk?: boolean }>;
