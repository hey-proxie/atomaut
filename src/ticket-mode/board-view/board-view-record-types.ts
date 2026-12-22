/**
 * Split out of `src/ticket-mode/board-view/view-types-and-filters.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: CheckHead, PullHead, QUEUE_CHILDREN_TITLE, StackBaseRecord, ViewTicket. The reasoning each declaration carries moved with it.
 */
// @ts-check

import type { RerunRecord } from "./check-rerun-record.ts";

export type ViewTicket = Readonly<{
  key: string; title: string; status: string; statusOrder: number; priority: number; project: string | null; parent?: string | null; uploads?: readonly string[];
  /** The keys of its open sub-issues, as the tracker last read them: see `source.ts`. */
  children?: readonly string[];
  /** The state another instance holds it in, when this instance holds no run for it (A11-144): the server sets it (`pick-taken.ts`); absent otherwise. */
  taken?: string;
  /** Why it cannot be queued yet: an open decision, or a screen's behaviour not grilled. The server sets it (`open-decisions.ts`); absent when it can be queued. */
  needsDecision?: Readonly<{ kind: string; reason: string }>;
}>;

/**
 * A pull request's head commit, and whether a reviewer other than the workers' account has approved it at that commit, as the last watch read them (A11-153). The rest is what the same read said
 * of the pull request's readiness to merge at that head (A11-179), each field absent until a watch has read it, and when the code host does not say it: `review` is `approved` only when the
 * newest verdict on the head approves and GitHub's own review decision does not still ask for a review or for changes, `changes-requested` when either says changes and a verdict is on the head, and `none` otherwise, a head nobody has reviewed included whatever the decision says (A11-340);
 * `red` is the required checks failing, and `pending` the required checks still running, and `mergeable` that GitHub says it merges cleanly (A11-258; `UNKNOWN`, still being computed, is not mergeable). `conflict` is present only while the host reads the pull request `CONFLICTING`, with the branch it merges into (null when the host did not say): the card
 * says it for any run (A11-293). `blockedSince` is when the board first read the pull request changes-requested at this head, kept while the head and the block
 * stay (A11-213): the stale-block flag counts from it.
 * `unmergedSince` (A11-291) is when the board first read the pull request approved at this head with its required checks green, mergeable and not in the merge queue, kept while the head and that reading stay: the "approved, not merging" card counts from it.
 * `notMerging` is the reason the watch gave once it had been so for `NOT_MERGING_MINUTES`, which is what makes the card say so; it stays while the reading does. `firstFlow` marks an approved head whose pull request adds the repository's first merge flow, which nothing can merge but a person.
 * `armedBlockedSince` (A11-481) is when the board first read the pull request approved at this head, auto-merge on, BLOCKED, out of the merge queue, not in conflict and with no required check red, whether or not one is still running or never reported;
 * `unarmedSince` is the same with auto-merge off. Each is kept while the head and that reading stay, is absent when the host does not say `armed`, `blocked` or `queue`, and is never set for a pull request into another branch than the default one: `needs_attention` counts from them.
 */
export type PullHead = Readonly<{
  head: string; approved: boolean; review?: "approved" | "none" | "changes-requested";
  /** The review comment the code host named at this head (`tickets.reviewComments`, code host contract 4.2): who posted it and when. The card names it where no review is at the head; IT IS NEVER AN APPROVAL. */
  commentReview?: Readonly<{ author: string; at: number }>; red?: readonly string[]; pending?: readonly string[]; mergeable?: boolean; conflict?: Readonly<{ base: string | null }>; blockedSince?: number;
  unmergedSince?: number; notMerging?: string; firstFlow?: true; armedBlockedSince?: number; unarmedSince?: number;
}>;

/**
 * What the board did about the red checks on one pull request at one head (A11-154): a fix round was started for them (`round`), the checks that failed for an
 * infrastructure reason were rerun (`rerun`), or they failed again on that head after their rerun and are named for a person (`named`). `note` is the line the
 * card shows for the last two. `not-ours` (A11-179) is a head whose red checks are all ones the run cannot mend, because they fail on the default branch or on pull requests that touch none of the
 * run's files: no round is started and nothing is rerun, `notOurs` names them, each with the ticket that owns it or null, and the record is made again on every watch, so it lasts only as long as the checks are red elsewhere.
 * `waitingOnMain` (A11-215) is which of `notOurs` were red on the default branch when the record was made: the checks the pull request waits on main to mend. When main reports them all passing, or the fix ticket the board filed for one merges (A11-428), the board brings the pull request up to date with main
 * and records `updated`, a head it did that from, whose `note` the card keeps showing until the new head's checks have run. `rerun` (A11-300) is on a `rerun` record of checks the code failed: see {@link RerunRecord}. `redAgain` (A11-343) is the checks a rerun the worker's reply asked for found red again; the record of every later head carries them, so a round that answers only those is `uncounted` toward the board's round cap, as is one that answers only checks the ticket's Decisions call unrelated.
 */
export type CheckHead = Readonly<{
  head: string; step: "round" | "rerun" | "named" | "not-ours" | "updated"; note?: string; notOurs?: Readonly<Record<string, string | null>>; waitingOnMain?: readonly string[]; rerun?: RerunRecord; redAgain?: readonly string[]; uncounted?: true;
  /** On a `not-ours` record (A11-428): the checks of `notOurs` that no `Blocked-by:` line or refusal names an owner for, each with the last error lines of its log, from which the board asks the writer for a fix ticket. */
  unowned?: Readonly<Record<string, readonly string[]>>;
  /** On a `not-ours` record (A11-428): the fix ticket the board filed for each held check it owns. When one's pull request merges the board brings the pull request up to date with main, so its checks run again with the fix. */
  fixes?: Readonly<Record<string, string>>;
  /** The board's fix tickets whose merge this pull request has taken (A11-428): it was brought up to date with main after each, or already had it. Carried from record to record of the pull request, so a merged fix it has not taken yet is still named as its owner, and one it has taken is not. */
  applied?: readonly string[];
}>;

/**
 * The branch a run was branched from: the blocker's key, the repository and branch, the commit it has the blocker's branch merged in up to (`sha`), and what
 * atomaut did since. `seen` is the head the blocker's branch moved to, while it is not merged in yet; `merged` is the last merge (from the old head to the
 * new); `conflict` is a merge that conflicted against that head, and its files: nothing is merged against that head again, and `capped` is the board's round cap
 * when the board's rounds were used up before the conflict was resolved. `rebased` and `failed` are what the rebase this replaced wrote: a record that holds
 * them is read as a merge, and is written as one the next time it changes.
 */
export type StackBaseRecord = Readonly<{
  key: string; repo: string; branch: string; sha: string;
  seen?: string;
  merged?: Readonly<{ from: string; to: string; at: number }>;
  conflict?: Readonly<{ head: string; files: readonly string[]; capped?: number }>;
  rebased?: Readonly<{ from: string; to: string; at: number }>;
  failed?: Readonly<{ head: string; reason: string }>;
}>;

export const QUEUE_CHILDREN_TITLE = "Queue this ticket's open sub-issues, in the order their blocking relations give, or by identifier where they give none";
