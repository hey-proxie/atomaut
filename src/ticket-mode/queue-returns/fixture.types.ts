import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { QueueFailure } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import type { HoldEvent } from "../../plugins/contracts/code-host-rows/record-shapes.types.ts";

/** What the tests of HEY-545 run while the board's log is taken. */
export type Act = () => Promise<unknown>;

/** What the sweep test's code host answers from, and what it was asked. */
export type World = { feedback: Partial<PullFeedback>; state: Partial<ReviewState>; events: readonly HoldEvent[]; failure: QueueFailure; asked: string[]; calls: string[] };

/** The answer of one of its reads. */
export type Answer = () => unknown;

/** The pull request the arm bot is asked for. */
export type AskedPull = Readonly<{ repo: string; number: number }>;

/** A removal the returns test judges: its run's `failure`, which removal of the head it is, and the head. */
export type Looked = Readonly<{ failure: QueueFailure | null; index: number; head: string }>;

/** The board's log while a test takes it: what was written, and the way to give the log back. */
export type TakenLog = Readonly<{ text: () => string; release: () => void }>;
