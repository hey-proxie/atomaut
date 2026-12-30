import type { Unreadable } from "../../lib/unreadable.types.ts";
import type { PullFeedback, PullQueue, QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { QueueFailure } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** The jobs of one removal's run, every one of which GitHub could not start: their names, the host's words for why (null when it gave none) and the run's address. */
export type UnstartedCause = Readonly<{ jobs: readonly string[]; cause: string | null; runUrl: string }>;

/**
 * What the board keeps of one pull request's newest judged removal (`at`, epoch milliseconds), at one `head`: `real` for a failure that is the code's to answer, `unstarted` for jobs GitHub could not start, or `unread` for a run that could not be read, asked again from `retryAt`.
 * `seen` is when the board last looked at the entry, to the day, which its age is counted from.
 * `returned` is the one put-back of this head for this reason: when it was asked (`at`) and after which removal (`after`). `why` is why the pull request was not put back, and `retryAt` then when a refused ask is made again.
 */
export type QueueReturn = Readonly<{
  head: string; at: number; seen?: number; real?: true; unread?: true; unstarted?: UnstartedCause;
  returned?: Readonly<{ at: number; after: number }>; why?: string; retryAt?: number;
}>;

/** What is kept of a removal for jobs GitHub could not start. */
export type UnstartedReturn = QueueReturn & Readonly<{ unstarted: UnstartedCause }>;

/** The record of every pull request, by address. */
export type QueueReturns = Readonly<Record<string, QueueReturn>>;

/** A change to one entry, undefined to leave the file as it is, and the clock (`now`) the other entries are aged by. */
export type Change = Readonly<{ change: (kept: QueueReturn | undefined) => QueueReturn | undefined; now: number }>;

/** What is kept of a pull request at a head, none when `entry` is absent, or why the record cannot be read. */
export type Kept = Readonly<{ entry?: QueueReturn }> | Unreadable;

/** A read of the run behind a removal: null when the code host could not say. */
export type RunRead = Readonly<{ failure: QueueFailure | null }>;

/** Reads the run behind one removal. */
export type ReadRun = () => Promise<QueueFailure | null>;

/** A removal to judge: the pull request's address, the head it was removed at, and the removal. */
export type Judged = Readonly<{ url: string; head: string; removal: QueueRemoval }>;

/** What judging a removal came to: what is kept of it (absent when the record cannot be read or written), and the run, when this call read it. */
export type Judgement = Readonly<{ entry?: QueueReturn; read?: RunRead }>;

/**
 * A removal for unstarted jobs to answer: the pull request at `url` as `read`, what is kept of it (`entry`), the start of its log line (`lead`), what else bars it (`barred`), and whether the ask is still owed just before it is made (`isStillOwed`).
 */
export type ReturnAsk = Readonly<{ context: PoolContext; url: string; read: PullFeedback; entry: UnstartedReturn; lead: string; barred?: string; isStillOwed?: () => boolean }>;

/** Why a pull request was not put back, and when a refused ask is made again. */
export type NotReturned = Readonly<{ why: string; retryAt?: number; claimedAt?: number }>;

/**
 * What came of it, with the sentence that names the cause and the run: `asked` when the arm bot was asked for this removal, now or before; `again` for a later removal of a head already put back once; `waiting` when something stops it (`why`); `queued` while the pull request is in the queue or armed, whether or not the board asked.
 */
export type ReturnOutcome =
  | Readonly<{ kind: "asked"; words: string; at: number }>
  | Readonly<{ kind: "again"; words: string }>
  | Readonly<{ kind: "waiting"; words: string; why: string }>
  | Readonly<{ kind: "queued"; words: string }>;

/** A run's open pull request whose newest removal is looked at: the run, the pull request as the watch read it, the record the run holds for it, and the note of a hold on it. */
export type RunPull = Readonly<{ entry: Entry; url: string; read: PullFeedback; known: QueueHead | undefined; note: string | null }>;

/** A run's pull request, at a head the board knows, with its queue as read and its newest removal. */
export type RunRemoval = RunPull & Readonly<{ head: string; queue: PullQueue; removal: QueueRemoval }>;

/** What looking at it came to: the `record` when it is answered here, or else the run that was read for the removal at `at`, for the queue's machine. */
export type RunAnswer = Readonly<{ record?: QueueHead; read?: RunRead & Readonly<{ at: number }> }>;

/** What the entry of a judged removal is made with: what is kept of the pull request, and the clock. */
export type EntryInput = Readonly<{ kept: QueueReturn | undefined; now: number }>;

/** The change that waits its turn. */
export type Next<T> = () => Promise<T>;
