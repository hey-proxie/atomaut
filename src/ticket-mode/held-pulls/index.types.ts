import type { QueueHead } from "../board-view/queue-head.types.ts";
import type { Hold } from "../merge-holds/decide.types.ts";
import type { UrlRead } from "../pool-watch/index.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { RoundCause } from "../queue/run-log.types.ts";

/** What a held pull request waits for: the clause that names it (`line`), what only the board's own answers add to it (`detail`, such as the place in line), which a comment leaves out, and what a person is to do (`action`). */
export type Waits = Readonly<{ line: string; detail?: string; action: string; unknown?: true; unsettled?: true }>;

/** Why a pull request with changes requested has no round: in words, and `unread` when the board has only not read the review yet. */
export type NoRound = Readonly<{ state: "none"; why: string; unread?: true }>;

/** Whether the round a pull request is owed is queued, running or answered already, or why there is none. */
export type RoundOwed = Readonly<{ state: "queued" | "running" | "answered" }> | NoRound;

/** What {@link roundOwed} decides from: the run, its pull request, the record that holds it, and whether a round already answered the review at its head. */
export type RoundFacts = Readonly<{ entry: Entry; url: string; hold: Hold | undefined; isAnswered: boolean }>;

/** What {@link waitsFor} decides from. `removed` is the record of the hold after the merge queue's removals, `head` what the board last read of the pull request, and `place` the queued run's place in line. */
export type WaitFacts = Readonly<{
  hold: Hold | undefined;
  entry: Entry | undefined;
  head: Readonly<{ head?: string; review?: string; red?: readonly string[]; pending?: readonly string[] }> | undefined;
  removed: QueueHead | undefined;
  cause: string;
  place: number | undefined;
  isPaused: boolean;
  /** What is still to be read before the queued run may start, if anything is. */
  unread: string | null;
  owed: RoundOwed | undefined;
}>;

/** One held pull request as `held-pulls.json` keeps it: its ticket, since when it is held, what it waits for, the comment that says so (`notice`), the one last posted, the one that could not be and when, and when the hold ended. */
export type HeldPull = Readonly<{ key: string; since: number; waits: string; notice: string; posted?: string; failed?: Readonly<{ notice: string; at: number }>; endedAt?: number; unsettledAt?: number }>;

/** The held pull requests, by address. */
export type HeldRecord = Readonly<Record<string, HeldPull>>;

/** A pull request the board holds now, as a pass finds it: its address, its ticket, since when, and what it waits for. */
export type Held = Readonly<{ url: string; key: string; since: number | undefined; waits: Waits }>;

/** The time of a pass, and whether the code host can edit a comment. */
export type NoticeDue = Readonly<{ now: number; canEdit: boolean }>;

/** What came of writing the comment of `held`: when it failed, or undefined once it is written; `at` is when it was written. */
export type NoticeWrite = Readonly<{ held: HeldPull; at: number; failedAt: number | undefined }>;

/** A held pull request as the queue of a pass has it. */
export type HeldOnBoard = Readonly<{ queue: Queue; entry: Entry | undefined; url: string; hold: Hold | undefined; place: number | undefined }>;

/** What says which round a held pull request is owed: its run, if any, the record that holds it, and the head it is at. */
export type OwedOf = Readonly<{ entry: Entry | undefined; url: string; hold: Hold | undefined; head: string | undefined }>;

/** A pull request of a run, by the run's ticket key. */
export type PullOfRun = Readonly<{ key: string; url: string }>;

/** The feedback watch of one repository. */
export type RepositoryWatch = (repository: string) => Promise<unknown>;

/** A round just queued: the run as it was before it, what queued it, its lines of feedback, and what the pass read. */
export type QueuedRound = Readonly<{ entry: Entry; cause: RoundCause; lines: readonly string[]; readable: readonly UrlRead[] }>;

/** A pull request of a round, by the run as it was before it and what the pass read. */
export type AskedAt = Readonly<{ entry: Entry; url: string; readable: readonly UrlRead[] }>;

/** A review that asks for changes at `head`, posted `at` (ms). `isSaid` once the log has said why no round answers it. */
export type SeenReview = { head: string; at: number; isSaid?: true; watches?: number };
