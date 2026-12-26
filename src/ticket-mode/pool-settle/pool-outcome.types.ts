import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { BaseMergeStep } from "../queue/run-log.types.ts";

/** What the board did about a pull request that conflicts with its base or is behind it, at one head: the step it took, the files of a conflict, and the reason a refusal gave. */
export type BaseMerge = Readonly<{ head: string; step: BaseMergeStep | "listing" | "refused"; files?: readonly string[] | null; baseSha?: string | null; reason?: string; at?: number }>;

/** What the board has done about each pull request's base, by the pull request's address. */
export type BaseMerges = ReadonlyMap<string, BaseMerge>;

/** A worker's reason for its outcome, with the evidence it lists. */
export type WorkerResult = Readonly<{ reason: string; evidence: readonly string[] }>;

/** A pull request's address with the feedback read on it. */
export type PullRead = Readonly<{ url: string; read: PullFeedback }>;

/** The options of reading a worker's outcome file: whether the run is a talk session. */
export type OutcomeReadOptions = Readonly<{ talk?: boolean }>;
