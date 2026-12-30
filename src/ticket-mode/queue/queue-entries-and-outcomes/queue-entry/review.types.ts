/** Part of a queue entry (`../queue-entry.types.ts`): what the board reads and posts on an open pull request: its files, verdict, stacking and heads. Types only. */
import type { FileRelease } from "../../../board-view/file-holds/file-release.types.ts";
import type { CancelledStop } from "../../../board-view/pull-requests/cancelled-rerun-words.types.ts";
import type { QueueHead } from "../../../board-view/queue-head.types.ts";
import type { CheckHead, PullHead, StackBaseRecord } from "../../../board-view/view-types-and-filters.ts";
import type { Entry } from "../queue-entry.types.ts";
import type { PullRequest } from "../run-outcome.types.ts";

/** The fields of a queue entry for what the board reads and posts on an open pull request: its files, verdict, stacking and heads. */
export type EntryReview = Readonly<{
  /**
   * The files each of its open pull requests changes, by URL, as the last watch read them: the footprint of a run with a pull request open. An
   * empty name in a list marks a list cut short: the files past those listed are unknown and hold nothing (`footprintOf`).
   */
  pullFiles?: Readonly<Record<string, readonly string[]>>;
  /** What the board last read of an idle run's files, and what it gave up on it (HEY-595). Dropped with the run; a new round or step starts with none. */
  fileRelease?: FileRelease;
  /**
   * Why a reviewer's verdict is not on one of the run's pull requests (A11-83): its reviewer ended without a review at the head, and the pool could
   * not post the verdict file it wrote. Set as the watch finds it, and cleared once a review at that head is on the pull request. The board shows it.
   */
  verdictNotPosted?: string;
  /**
   * When the pool next starts a fresh reviewer for the heads `verdictNotPosted` says (A11-485), epoch ms: the earliest of their retries, set only when every one of them has a retry scheduled. A wait with one is moved on by the pool,
   * so the `unrouted-human-wait` signal counts it only once the retry is overdue. Cleared with `verdictNotPosted`.
   */
  verdictRetryAt?: number;
  /**
   * What a stacked pull request needs said of its base, by URL (A11-106): a merged base that could not be retargeted, or a branch that is gone. Set as the sweep
   * finds it, and cleared once every pull request's base is current. The board shows it.
   */
  retargets?: Readonly<Record<string, string>>;
  /**
   * The blocker's branch this run was branched from, and the commit it was at, with what atomaut did to keep the run on it (A11-116). Set once the
   * worktree is made from the branch (`stack-base.json`), and carried through a review round, which the pool rebases before it starts.
   */
  stackBase?: StackBaseRecord;
  /**
   * The commit each open pull request of the run was at when it ended, by URL (A11-153): a pull request now at another head has been answered. Set from the
   * read the end of the run makes, or, where that failed or the run was stored before this, from the first watch. Agent-org's own merge into the branch moves
   * it. Dropped when the run ends again or is resumed, since a round records its own.
   */
  outcomeHeads?: Readonly<Record<string, string>>;
  /**
   * The open pull requests a `needs-human` run ended with changes requested at their head, by URL, with the head it was blocked at (A11-258): what it stopped on, read by the same read as {@link Entry.outcomeHeads}. The head is kept apart
   * because atomaut's own merge of main moves `outcomeHeads`, and a review that reads absent on that new head is no lift. A review lifted at the blocked head, with the pull request mergeable, clears the run's question. Unset when none was blocked or the read failed; dropped where `outcomeHeads` is.
   */
  outcomeBlocks?: Readonly<Record<string, string>>;
  /** The head of each open pull request, by URL, that the board has already started a round for because its changes-requested review stood past the stale-block limit (A11-352): one round for each head, so a worker that answers without a push is not asked again, and a person is told. Kept across rounds. */
  blockAsked?: Readonly<Record<string, string>>;
  /**
   * The pull requests the run opened while it ran, as the hook recorded the addresses its creating commands printed (A11-358): a pull request in another repository that no outcome lists is still the run's, and is watched. Added to the pull requests
   * the outcome lists ({@link pullsOf}), kept through every round, and only ever added to.
   */
  opened?: readonly PullRequest[];
  /** Each open pull request's head now, and whether it is approved at that head, by URL, as the last watch read them (A11-153). Written only when it changes. */
  pullHeads?: Readonly<Record<string, PullHead>>;
  /**
   * The head each open pull request's red checks were last answered at, by URL (A11-154): one round, or one rerun, for each head, so a head that stays red after its round
   * and a restart of the board start no second round for it. Carried through a review round. A pull request that is no longer open is dropped from it.
   */
  checkHeads?: Readonly<Record<string, CheckHead>>;
  /**
   * The run this ticket was queued to start next, held back while a conflict round on one of its earlier pull requests runs ahead of it (A11-286): the entry is replaced by that round, and this is restored, queued again, once the round has
   * pushed (`restoreAfterRound`). A round that ends asking a person keeps it, so the next step still waits. Carried through every round the board starts on the ticket.
   */
  afterRound?: Entry;
  /**
   * What the board did about the merge queue's removals of each open pull request, by URL (A11-264): one round for the removals at a head, however many follow it, and the hold from the arm bot once the third removal
   * for failed checks finds no push between. Carried through a review round, so a round that has not pushed yet does not answer the same removal again. A pull request that is no longer open is dropped from it.
   */
  queueHeads?: Readonly<Record<string, QueueHead>>;
  /**
   * The open pull requests of the run the board has stopped rerunning the cancelled runs of, by URL (A11-403): the head their third cancelled run blocked them at, and the line the card shows. Written by the watch that reads the stop in the run's log, and dropped
   * when the head moves or the watch no longer reads cancelled runs blocking it. Not carried through a round: the next watch reads it again.
   */
  cancelledRerunStopped?: Readonly<Record<string, CancelledStop>>;
}>;
