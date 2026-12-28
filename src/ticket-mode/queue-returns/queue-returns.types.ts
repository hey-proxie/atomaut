import type { PullFeedback, QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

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

/** The record of every pull request, by address. */
export type QueueReturns = Readonly<Record<string, QueueReturn>>;

/** A removal to judge: the pull request's address, the head it was removed at, and the removal. */
export type Judged = Readonly<{ url: string; head: string; removal: QueueRemoval }>;

/** What judging a removal came to: what is kept of it (null when the record cannot be read or written), and the run, when this call read it (`undefined` when it did not). */
export type Judgement<Failure> = Readonly<{ entry: QueueReturn | null; failure: Failure | null | undefined }>;

/**
 * A removal for unstarted jobs to answer: the pull request at `url` as `read`, what is kept of it (`entry`), the start of its log line (`lead`), what else bars it (`barred`), and whether the ask is still owed just before it is made (`isStillOwed`).
 */
export type ReturnAsk = Readonly<{ context: PoolContext; url: string; read: PullFeedback; entry: QueueReturn; lead: string; barred?: string; isStillOwed?: () => boolean }>;

/**
 * What came of it, with the sentence that names the cause and the run: `asked` when the arm bot was asked for this removal, now or before; `again` for a later removal of a head already put back once; `waiting` when something stops it (`why`); `queued` while the pull request is in the queue or armed, whether or not the board asked.
 */
export type ReturnOutcome =
  | Readonly<{ kind: "asked"; words: string; at: number }>
  | Readonly<{ kind: "again"; words: string }>
  | Readonly<{ kind: "waiting"; words: string; why: string }>
  | Readonly<{ kind: "queued"; words: string }>;
