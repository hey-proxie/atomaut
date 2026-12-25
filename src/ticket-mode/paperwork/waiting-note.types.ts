import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { Blocked } from "../reviewer-port/reviewer-memory-file.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { Told, ToldSet } from "./told.types.ts";

/** A set of gaps the worker is still to be told. */
export type Due = ToldSet & Readonly<{ blocked: Blocked }>;

/** The read of one waiting run's pull requests. `isStillWaiting` answers whether the run that was read still waits. */
export type WaitingRead = Readonly<{ context: PoolContext; entry: Entry; reads: ReadonlyMap<string, PullFeedback>; isStillWaiting: () => boolean }>;

/** A pull request whose head is looked for: the pool, the sets told, the pull request and the head this pass read, if the host named one. */
export type PullHeadQuery = Readonly<{ context: PoolContext; told: Told; url: string; head: string | undefined }>;

/** A pull request at a known head, whose hold is looked for among the sets not yet told. */
export type UntoldHoldQuery = Readonly<{ context: PoolContext; told: Told; url: string; head: string }>;

/** What a tell was about: the run, the sets told, and herdr's refusal, or null. */
export type TellOutcome = Readonly<{ entry: Entry; due: readonly Due[]; refusal: string | null }>;

/** Adds to the record, or takes back from it. */
export type RecordWrite = () => void;

/** Work that writes to standard error and settles. */
export type Work = () => Promise<unknown>;

/** Puts back the standard error writer that was replaced. */
export type RestoreStderr = () => void;
