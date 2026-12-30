import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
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

/** A pull request with its review state. */
export type PullWithState = { url: string; state: ReviewState };

/** A workflow run of a head that a rerun was asked for. */
export type RerunRecord = { url: string; head: string; run: string };
