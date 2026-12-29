import type { CheckLogOptions } from "../../plugins/contracts/code-host/ci.types.ts";
import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import type { BoardSignal } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

export type World = Readonly<{ rollup?: unknown[]; log?: string | "unreadable"; unrequiredRed?: string[]; checksCut?: string }>;

export type Board = { urls: string[] | null; states: Record<string, ReviewState | null>; started: string[]; carried: string[]; entries: Entry[]; reviewerOn: boolean; moves?: Readonly<Record<string, string>> };

/** An action a test awaits. */
export type AsyncStep = () => Promise<void>;

/** Puts back what a test swapped out. */
export type Restore = () => void;

/** The code host calls a rerun test needs. */
export type RerunHost = { rerunFailedChecks: unknown };

/** The code host calls a log test needs. */
export type LogHost = { readCheckLog: unknown };

/** A test board: its pool context and its state folder. */
export type TestBoard = { ctx: PoolContext; stateDir: string };

/** What the board asked of the host for one head: the workflow runs whose rerun it took, and how many times the host refused one. */
export type Rerun = Readonly<{ taken: readonly string[]; refused: number }>;

/** What the board remembers for the life of its process: the refusal reasons of the job logs it read, and when a log last could not be read (by the job's address), and the reruns it made (by `url@head`). */
export type Memory = Readonly<{ reasons: Map<string, readonly string[]>; unreadAt: Map<string, number>; reruns: Map<string, Rerun> }>;

/** The address of the failing `deliberateRefusals` job (null when the host names none), as {@link refusalCheckOf} found it. */
export type RefusalCheck = Readonly<{ detailsUrl: string | null }>;

/** What one pull request came to: its signal (null when it is not stuck), or unknown when its state could not be read. */
export type Reading = Readonly<{ signal: BoardSignal | null }> | "unknown";

/** One pull request the detector looks at: its address, its review state, whether a reviewer is started for its head, and the ticket whose run holds it (null when none does). */
export type Looked = Readonly<{ url: string; state: ReviewState; started: boolean; key: string | null }>;

/** A pull request with its review state. */
export type PullWithState = { url: string; state: ReviewState };

/** The details link a refusal check carries, if it has one. */
export type RefusalDetails = { detailsUrl?: unknown };

/** A workflow run of a head that a rerun was asked for. */
export type RerunRecord = { url: string; head: string; run: string };

/** Told that the host answered nothing about a log, with why, so the caller asks again. */
export type OnNoAnswer = CheckLogOptions["onNoAnswer"];
