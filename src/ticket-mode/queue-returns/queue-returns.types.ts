import type { Unreadable } from "../../lib/unreadable.types.ts";
import type { PullFeedback, PullQueue, QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { QueueFailure } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { MainRead } from "../pool-checks/pool-foreign-checks.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { MainReds } from "./main-reds.types.ts";

/** The jobs of one removal's run, every one of which GitHub could not start: their names, the host's words for why (null when it gave none) and the run's address. */
export type UnstartedCause = Readonly<{ jobs: readonly string[]; cause: string | null; runUrl: string }>;

/** The jobs that failed in one removal's run, the roll-up aside, with the run. */
export type FailedJobs = Readonly<{ names: readonly string[]; runId: number; runUrl: string }>;

/** What the first judgement of a failure is made by: the default branch's checks now, the stretches each was seen red, and when the head was queued. */
export type Seen = Readonly<{ main: MainRead; reds: MainReds; queued: Stretch }>;

/** A removal kept with its failed jobs, and those jobs. */
export type Failed = Readonly<{ entry: QueueReturn; failed: FailedJobs }>;

/** What came of a removal, and whether the default branch still holds it back. */
export type Came = Readonly<{ outcome: ReturnOutcome; isOnHold: boolean }>;

/** A removal to answer with no round, and why. */
export type SparedRemoval = Readonly<{ entry: QueueReturn; spared: Spared }>;

/** What the first judgement of a removal is made of. */
export type Judging = Failed & Readonly<{ main: MainRead }>;

/** Whose the failure of the removal `entry` is of has been judged to be. */
export type Decision = Readonly<{ entry: QueueReturn; whose: Readonly<{ own: true }> | Readonly<{ mains: true }> }>;

/** A stretch of time, in epoch milliseconds. */
export type Stretch = Readonly<{ from: number; to: number }>;

/** What the default branch says of a removal's failed jobs. */
export type MainVerdict = Readonly<{ kind: "own" }> | Readonly<{ kind: "mended" }> | Readonly<{ kind: "unsure" }> | Readonly<{ kind: "waiting"; jobs: readonly string[] }>;

/**
 * Why a removal is answered with a put-back and no round: the sentence that names the cause, and what it still waits for before the arm bot is asked (`wait`).
 */
export type Spared = Readonly<{ words: string; wait?: string }>;

/**
 * What the board keeps of one pull request's newest judged removal (`at`, epoch milliseconds), at one `head`: `real` for a failure that is the code's to answer, `unstarted` for jobs GitHub could not start, or `unread` for a run that could not be read, asked again from `retryAt`.
 * `seen` is when the board last looked at the entry, to the day, which its age is counted from.
 * `timedOut` is a removal because the queue's time ran out. A `real` one keeps its `failed` jobs until the default branch has been asked about them: `mains` once it had them too, `own` once it is the change's to answer.
 * `returned` is the newest put-back of this head: when it was asked (`at`) and after which removal (`after`). `putBack` is every removal of this head it was put back after, `unstartedAsked` says one of those was for unstarted jobs, and `excused` every removal of this head for a failure the default branch had too. `why` is why the pull request was not put back, and `retryAt` then when a refused ask is made again.
 */
export type QueueReturn = Readonly<{
  head: string; at: number; seen?: number; real?: true; unread?: true; unstarted?: UnstartedCause; timedOut?: true; failed?: FailedJobs; mains?: true; own?: true;
  returned?: Readonly<{ at: number; after: number }>; putBack?: readonly number[]; unstartedAsked?: true; excused?: readonly number[]; why?: string; retryAt?: number;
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
 * A removal the change did not cause, to answer: the pull request at `url` as `read`, what is kept of it (`entry`), why it is not the change's (`spared`), the start of its log line (`lead`), what else bars it (`barred`), and whether the ask is still owed just before it is made (`isStillOwed`).
 */
export type ReturnAsk = Readonly<{ context: PoolContext; url: string; read: PullFeedback; entry: QueueReturn; spared: Spared; lead: string; barred?: string; isStillOwed?: () => boolean }>;

/** The claim to take back: the removal's `entry`, when it was claimed, and why the ask was not made. */
export type Unclaim = Readonly<{ entry: QueueReturn; claimedAt: number | undefined; refused: Readonly<{ why: string; retryAt?: number }> }>;

/** Why a pull request was not put back, and when a refused ask is made again. */
export type NotReturned = Readonly<{ why: string; retryAt?: number; claimedAt?: number }>;

/**
 * What came of it, with the sentence that names the cause: `asked` when the arm bot was asked for this removal, now or before; `again` for a later removal of a head that has had its put-backs (`why`); `waiting` when something stops it (`why`); `queued` while the pull request is in the queue or armed, whether or not the board asked.
 */
export type ReturnOutcome =
  | Readonly<{ kind: "asked"; words: string; at: number }>
  | Readonly<{ kind: "again"; words: string; why: string }>
  | Readonly<{ kind: "waiting"; words: string; why: string }>
  | Readonly<{ kind: "queued"; words: string }>;

/** A run's open pull request whose newest removal is looked at: the run, the pull request as the watch read it, the record the run holds for it, and the note of a hold on it. */
export type RunPull = Readonly<{ entry: Entry; url: string; read: PullFeedback; known: QueueHead | undefined; note: string | null }>;

/** A run's pull request, at a head the board knows, with its queue as read and its newest removal. */
export type RunRemoval = RunPull & Readonly<{ head: string; queue: PullQueue; removal: QueueRemoval }>;

/** What looking at it came to: the `record` when it is answered here, or else the run that was read for the removal at `at`, for the queue's machine. */
export type RunAnswer = Readonly<{ record?: QueueHead; read?: RunRead & Readonly<{ at: number }> }>;

/** The pull request whose kept removal is asked about. */
export type SparedLook = Readonly<{ url: string; entry: QueueReturn | undefined }>;

/** What the entry of a judged removal is made with: what is kept of the pull request, and the clock. */
export type EntryInput = Readonly<{ kept: QueueReturn | undefined; now: number }>;

/** The change that waits its turn. */
export type Next<T> = () => Promise<T>;
