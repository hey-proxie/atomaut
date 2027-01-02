/** The record a queue entry carries on the board: a run's fields as the board reads them, and the parts of it, each named for what it records. */
import type { CrashRetry } from "../outside-calls/crash-retry.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes/queue-entry.types.ts";
import type { RerunRecord } from "./check-rerun-record.types.ts";
import type { FileRelease } from "./file-holds/file-release.types.ts";
import type { MovedPath, ReplanMove } from "./file-holds/moved-paths.types.ts";
import type { OverlapStackRecord } from "./file-holds/overlap-stack.types.ts";
import type { CancelledStop } from "./pull-requests/cancelled-rerun-words.types.ts";
import type { BlockerPullDeclared, PartialOverruled, PullDeclared } from "./pull-requests/pull-declared.types.ts";
import type { QueueHead } from "./queue-head.types.ts";
import type { CiView } from "./run-view/ci-note.types.ts";
import type { MergedStep, PlanStep, StepBase } from "./steps/plan-steps.types.ts";

/** A line of a ticket's After-merge section, and who runs it, or null when the line names no one (A11-173). */
export type AfterMergeLine = Readonly<{ line: string; owner: string | null }>;

/**
 * What the board did about the red checks on one pull request at one head (A11-154): a fix round was started for them (`round`), the checks that failed for an
 * infrastructure reason were rerun (`rerun`), or they failed again on that head after their rerun and are named for a person (`named`). `note` is the line the
 * card shows for the last two. `not-ours` (A11-179) is a head whose red checks are all ones the run cannot mend, because they fail on the default branch or on pull requests that touch none of the
 * run's files: no round is started and nothing is rerun, `notOurs` names them, each with the ticket that owns it or null, and the record is made again on every watch, so it lasts only as long as the checks are red elsewhere.
 * `waitingOnMain` (A11-215) is which of `notOurs` were red on the default branch when the record was made: the checks the pull request waits on main to mend. When main reports them all passing, or the fix ticket the board filed for one merges (A11-428), the board brings the pull request up to date with main
 * and records `updated`, a head it did that from, whose `note` the card keeps showing until the new head's checks have run. `rerun` (A11-300) is on a `rerun` record of checks the code failed: see {@link RerunRecord}. `redAgain` (A11-343) is the checks a rerun the worker's reply asked for found red again; the record of every later head carries them, so a round that answers only those is `uncounted` toward the board's round cap, as is one that answers only checks the ticket's Decisions call unrelated.
 * `answeredTo` (HEY-583) is on a `round` or `named` record: when the newest failure it answers finished, or when the board decided it where the host says no time; a failure that finished later is a new one. `reruns` is how many reruns the board has made at the head for red checks, carried by every later record of it.
 */
export type CheckHead = Readonly<{
  head: string; step: "round" | "rerun" | "named" | "not-ours" | "updated"; note?: string; notOurs?: Readonly<Record<string, string | null>>; waitingOnMain?: readonly string[]; rerun?: RerunRecord; redAgain?: readonly string[]; uncounted?: true; answeredTo?: number; reruns?: number;
  /** On a `not-ours` record (A11-428): the checks of `notOurs` that no `Blocked-by:` line or refusal names an owner for, each with the last error lines of its log, from which the board asks the writer for a fix ticket. */
  unowned?: Readonly<Record<string, readonly string[]>>;
  /** On a `not-ours` record (A11-428): the fix ticket the board filed for each held check it owns. When one's pull request merges the board brings the pull request up to date with main, so its checks run again with the fix. */
  fixes?: Readonly<Record<string, string>>;
  /** The board's fix tickets whose merge this pull request has taken (A11-428): it was brought up to date with main after each, or already had it. Carried from record to record of the pull request, so a merged fix it has not taken yet is still named as its owner, and one it has taken is not. */
  applied?: readonly string[];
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

/** A pull request as a run records it: its web address, and the repository it is in, which is the name `clones` gives it. */
export type PullRef = Readonly<{ url: string; repo?: string }>;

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

/** Where a queued run stands for the next free slot, 1 for the next one, and why. `keepsSlot` marks an urgent run whose planner's slot is kept while its plan and blockers are read. */
export type StartPlace = Readonly<{ place: number; reason: string; keepsSlot?: true }>;

/**
 * A ticket that blocks a queued one: its key, its state's type and name in the tracker, and, where the tracker gave them, its branch and the state
 * of each pull request it links, by URL.
 */
export type ViewBlocker = Readonly<{ key: string; state: string; status: string; branch?: string; head?: string; pulls?: Readonly<Record<string, string>> }>;

/** A worker's proposed edit to its ticket's text, as a run records it (A11-91): only whether it is there matters to the board. */
export type ViewEdit = Readonly<{ title?: string; description?: string; why: string; base?: Readonly<{ title: string; description: string }> }>;

/** The repositories a run is placed by, declared once, on the queue's own entry. */
type PlacedRepositories = Pick<Entry, "plannedRepo" | "projectRepo" | "competing">;

/** The fields of a queue entry the board reads. */
export type ViewEntry = PlacedRepositories & Readonly<{
  ticket: Readonly<{ key: string; url?: string; branch?: string }>; phase: string; outcome?: Readonly<{ kind: string; prs?: readonly PullRef[]; edit?: ViewEdit; reason?: string; where?: string; unreadable?: boolean; escalation?: string; finished?: boolean; left?: string }>; waiting?: boolean;
  /** What the first line of the dialog a waiting run sits on says, when the pool could read one (A11-174). */
  prompt?: string;
  /** Set while the run's worker is out of Claude allowance (A11-434): the message, when the allowance returns (ms) and when the run was first held (ms). */
  allowance?: Readonly<{ text: string; until: number; since: number }>;
  /** Set while the run's pane is at Claude Code's login screen (HEY-120): when the board first held it. The run reads Waiting: Claude login. */
  loginHeld?: Readonly<{ since: number }>;
  /** Set while the model provider has not answered the run (HEY-640): the card says how often the board has told it to carry on. */
  providerWait?: Readonly<{ at: number; tries: number }>;
  /** A Claude Code safety prompt the pool answered No to on this run, the command it asked about (A11-174) and the subagent that raised it, absent for the main agent (A11-209). */
  declined?: Readonly<{ command: string; agent?: string }>;
  trackerState?: string; pullStates?: Readonly<Record<string, string>>; queuedAt?: number; startedAt?: number; finishedAt?: number; workspace?: string;
  pane?: string; blockers?: readonly ViewBlocker[]; model?: string; effort?: string;
  /** The blockers the run no longer waits on, because the planner broke a wait cycle at them (A11-497), with the planner's reason. */
  brokenBlockers?: readonly Readonly<{ key: string; reason: string; by?: "decision" | "step" | "deadline" | "pullRequest" }>[];
  /** Set while the run is the planner's round for a wait cycle (A11-497): the cycle it decides on. It waits on no blocker. */
  cycleRound?: Readonly<{ id: string }>;
  /** Why the plan of a queued run could not be downloaded, which holds it back (A11-125). */
  pathsFailure?: string;
  /** When the board asks for the plan again after `pathsFailure` (A11-364). */
  pathsRetryAt?: number;
  /** When the blockers were last read, and why the last read of them failed with when the board asks again (A11-364): the age of what a start is decided on, and the reason a run is held for blockers it could not read. */
  blockersReadAt?: number;
  blockersFailure?: Readonly<{ error: string; retryAt: number }>;
  /** Set on a queued run whose repository the board holds (HEY-109): the clone key and the hold's sentence. The board sends it with the list; it is not kept on the run. The run reads Blocked, with the sentence as its note. */
  repoHold?: Readonly<{ repo: string; reason: string }>;
  /** Set on a finished run, one that stopped on a reviewer's block (HEY-277) or one awaiting review (HEY-325), while the reviewer looks at a pull request again: those pull requests. The board sends it with the run; it is not kept on the run. The run reads Awaiting review. */
  rereviewing?: readonly string[];
  /** Set on a finished run with a pull request whose reviewer's start has been refused for 10 minutes (HEY-706): that pull request's line, by its address. The board sends it with the run; it is not kept on the run. */
  noReviewer?: Readonly<Record<string, string>>;
  /** Its place in the start order (HEY-276), on a queued run that can start or keeps its planner's slot. The server works it out as it serves the queue (`start-order/start-place.ts`) and never stores it. */
  startPlace?: StartPlace;
  /** The version of atomaut the run was started on, and, when a breaking update stopped it and queued it again, when and for which release (A11-169). */
  toolVersion?: string;
  stoppedForUpdate?: Readonly<{ at: number; target: string }>;
  /** Set when its worker declared a wait on other tickets and the board stopped the run and queued it again behind them (A11-272): the tickets, and the state last read of each the tracker does not list as a blocker yet. */
  stoppedForBlocker?: Readonly<{ at: number; keys: readonly string[]; until?: number; pullWaits?: Readonly<Record<string, Readonly<{ until: "opened" | "merged" }>>>; states?: Readonly<Record<string, string>>; released?: readonly Readonly<{ key: string; by: "unlink" | "decision" | "deadline" | "pullRequest"; at: number }>[] }>;
  /** Set on a run the board holds for its ticket's CI spend (A11-261): why, and `released` once it has been held through two passes of the board. A queued run is a wait on the card until then. */
  ciHold?: Readonly<{ reason: string; released?: true }>;
  /** What the run's and the ticket's pushes cost in CI, as the server reads it from the workflow runs of the ticket's branch (A11-261). Absent until the board has read a run. */
  ci?: CiView;
  /** When a running run's agent was first seen idle at its prompt (A11-279), and whether its pane showed background work when the board last looked: `needs_attention` lists an idle one (HEY-5). */
  idleSince?: number;
  idleBackground?: true;
  /** The board's last resume prompt to a running run (A11-279): when, after a restart or an idle spell since `idleSince`, and herdr's refusal when it would not take it. */
  resume?: Readonly<{ at: number; after: "restart" | "idle"; idleSince?: number; refused?: string; environment?: "restored" | "missing" }>;
  /** Set while a re-review at an unchanged head stays not convinced (A11-290): what the reviewer, the worker and the planner last said, and where it stands. The stale-block flag waits for it, and says it. */
  standoff?: Readonly<{ url: string; head: string; reasons: string; reply: string | null; stage: string; planner?: Readonly<{ decision: string; reason: string }>; decidedAt?: number }>;
  /** Set on a finished run the planner marked as waiting on another ticket (A11-343): the ticket, why, and when. The run reads Waiting. */
  waitingOnTicket?: Readonly<{ key: string; reason: string; since: number }>;
  /** Set on a run that crashed on a transient network error and the board starts again by itself (A11-345, A11-399): the card says when. */
  crashRetry?: CrashRetry;
  /** Set on a queued round or talk session held back by the working agent of an earlier session: what it waits for (A11-154). */
  sessionWait?: string;
  /** Set on a queued run that does not fit the host now (HEY-143): why it waits. */
  fitWait?: Readonly<{ wait: string; brief: string; on?: WaitOn; givesWay?: true }>;
  /** Set on a round or talk session started after the board closed the leftover of an earlier session beside it: what it closed (A11-154). */
  sessionNote?: string;
  /** Set when a person started the run past the overlap it was Blocked on: the run it overlapped, and where (A11-125). */
  overlapOverride?: Readonly<{ holder: string; pull: string | null; path: string | null; at: number }>;
  /** Set on a queued run held by a blocker or by the files of another run: the ticket it waits on and when the board first saw it wait on that one (A11-298). */
  waitSince?: Readonly<{ on: string; since: number }>;
  /** Set on a queued run that waits on overlap or is held by a reservation: when the board first saw it wait that way (A11-556). */
  overlapSince?: number;
  /** Set on a queued run that has waited on overlap past `tickets.overlapReserveMinutes`: it holds a reservation on its files from then (A11-556). */
  reservedSince?: number;
  /** Set beside `overlapSince`: the repository-prefixed paths of its claim the run has waited on in this wait, which its reservation covers (HEY-297). */
  waitedPaths?: readonly string[];
  /** Set while a wait of the run names no file, so its reservation covers its whole claim (HEY-297). */
  waitedUnnamed?: true;
  /** The repositories the run has made worktrees in, once it has made any. */
  repos?: readonly string[];
  /** Set while the ticket still needs its plan: the model and effort its planning run uses. */
  plan?: Readonly<{ model: string; effort: string }>;
  /** Its plan was written by a planning run, not agreed with a person. */
  planned?: boolean;
  /** Set on a queued or planning run whose plan is stale: the description it was planned against and the one the ticket has now (A11-167). */
  ticketChange?: Readonly<{ at: number; from: string; to: string }>;
  /** The changes to its ticket's description sent to the live worker, in order (A11-167). */
  ticketChanges?: readonly Readonly<{ at: number; from: string; to: string }>[];
  /** What the planner of this queued run was given from its blockers' merged pull requests, by the pull request's address (A11-167). */
  learned?: Readonly<Record<string, Readonly<{ key: string; number: number; file: string }>>>;
  /** Set on a review run: the pull requests a person approved. */
  review?: readonly PullRef[];
  /** The run of a batch planner's tickets that its tickets share: one session, one terminal (A11-171). */
  batch?: string;
  /** The finished run a talk session resumes, which the session replaced on the board: a blocker's talk session is judged by it, not as more work on the ticket (A11-206). */
  talkFrom?: Omit<ViewEntry, "talkFrom">;
  /** What each merged pull request of this queued run's blockers declared of its blocker's ticket in its body, by the pull request's address, once the sweep read it (A11-206). */
  blockersDeclared?: Readonly<Record<string, BlockerPullDeclared>>;
  /** The merged pull requests of its blockers whose findings the sweep could not learn (HEY-409). */
  findingsUnread?: readonly string[];
  /** The heads the reviewer approved after reading a decision, which ended the Decisions round with no worker (HEY-325). */
  decisionsSettled?: Readonly<{ pulls: readonly Readonly<{ url: string; head: string }>[] }>;
  /** A person opened this run's saved session to talk to its agent: the run is Talking while that session is live or waiting for them (A11-171). */
  talk?: boolean;
  /** What remains of the ticket, when the worker declared its pull requests partial: the run's merge does not finish the ticket (A11-92, A11-168). */
  partial?: string;
  /** What the run's merged pull requests declared of the ticket in their bodies, recorded once they are read (A11-181): see {@link PullDeclared}. Unset until read. */
  declared?: PullDeclared;
  /** Set on a finished run whose merged pull requests' bodies could not be read, or are overdue (HEY-408): the merge's time in milliseconds, and why in one line. The run reads Needs you. Written by `recordDeclarationUnread`, dropped once the bodies are read. */
  declarationUnread?: Readonly<{ since: number; why: string }>;
  /** Set when the merged pull request's declaration overruled the outcome's `partial`: the card names both and the board followed the pull request (A11-181). */
  partialOverruled?: PartialOverruled;
  /** The plan steps of this ticket whose pull requests merged, in order, with the pull requests that finished each: the run is the next step (A11-168). */
  steps?: readonly MergedStep[];
  /** The work that merged before this run, for a run queued for what remains of a merged partial run (HEY-225). */
  continues?: Readonly<{ prs: readonly string[]; remains: string; part?: PlanStep }>;
  /** The open pull request of the step before this run's, which the run is stacked on (A11-557). */
  stepBase?: StepBase;
  /** Set when a person moved the ticket to its completed state while the run's work was partial: the person's move wins and the run reads Completed (A11-178). */
  completedBy?: "person";
  /** Why the board could not put back a ticket the tracker's integration completed while the run's work was partial: the card flags the run (A11-178). */
  reopenFailure?: string;
  /** The ticket's After-merge lines, wherever it writes them (HEY-549), listed once its pull requests merged, each with who runs it (A11-173). Unset until listed; empty is never recorded. */
  afterMerge?: readonly AfterMergeLine[];
  /** How many numbered steps the ticket's plan has, read once from the plan file when a partial pull request merged without saying (A11-173). 0 when the plan has none. */
  planSteps?: number;
  /** The repository-prefixed paths its plan says its work touches, as last read: unset until read, empty when the plan declares none. */
  paths?: readonly string[];
  /**
   * The paths its ticket's `## Region` names (A11-374), as `<repo>:<path>`, or `:<path>` where the Region names no repository this machine clones (the run's own, see `repoOf`). Unset until the ticket's text was read; empty when the Region names none. A queued run with no plan
   * paths and no pull request claims these (`claimOf`).
   */
  regionPaths?: readonly string[];
  /** The files its repositories declare generated (`<repo>:<path>`, A11-558), as the board last read them: no claim of this run counts them for overlap (`countsForOverlap`). Unset until read, and where no repository declares any. */
  generated?: readonly string[];
  /** The paths this run claims that a merged pull request moved, as the board last found them in its clones (HEY-444); see {@link throughMoves}. */
  movedPaths?: readonly MovedPath[];
  /** The moves a planning run that replaces a stale plan was queued with: its brief names them and its card says so. Dropped once the new plan is attached. */
  movedFor?: readonly ReplanMove[];
  /** The board's `tickets.neverHold` entries (HEY-319), stamped on the run by each pass: no claim of this run counts a path they name (`isNeverHeld`). Unset where the setting names none. */
  neverHold?: readonly string[];
  /** The files a run holds and no others, set only on the idle fill's stand-in for a queued run that holds a reservation (`holdersOf`): what `reservedClaim` found, which is not read again as a plan's claim. */
  reservedFiles?: readonly string[];
  /** The commit the run's own branch is at on the remote of the repository it works in, once the board read it pushed there (A11-374): what a queued run that overlaps this one builds on while this one has no pull request. */
  pushed?: Readonly<{ repo: string; head: string }>;
  /**
   * The files the run's worktree has committed beyond its repository's default branch (A11-452), as `<repo>:<path>`, read from `git diff --name-only <default>...HEAD` in the worktree while the run has no pull request. A run at work holds these
   * (with its plan's paths) and not its whole repository (`holderClaimOf`). Unset until read, and when the worktree cannot be read: the run then holds its whole repository, as before. Empty when the worktree was read and holds no
   * commit: the run holds its whole repository too, unless it waits on a person (A11-533).
   */
  committedFiles?: readonly string[];
  /** The run this one was started stacked on because their files overlap (A11-374): see {@link OverlapStackRecord}. Cleared once the base's work is over (`dropSettledOverlapStacks`). */
  overlapStack?: OverlapStackRecord;
  /** The paths each step section of its plan lists, by step number, when the plan has step sections that list any (A11-175): see `currentStepPaths`. */
  stepPaths?: Readonly<Record<string, readonly string[]>>;
  /**
   * The files each open pull request of the run changes, by URL, as the last watch read them, in the repository the pull request is in. An empty
   * name in a list marks a list cut short: the files past the ones listed are unknown and hold nothing, see {@link footprintOf}.
   */
  pullFiles?: Readonly<Record<string, readonly string[]>>;
  /** What the board last read of an idle run's files, and what it gave up on it (HEY-595). */
  fileRelease?: FileRelease;
  /** The tickets of its batch its planner said it waits on to merge, rather than stacking on: the keys of its blockers that must merge first. */
  waitMerged?: readonly string[];
  /** Set once a publish run posted its pull requests: when, and the first message's web address, or null when it gave none. */
  published?: Readonly<{ link: string | null; at?: number }>;
  /** Where the run ran, recorded when it started (A11-219): see `runTimeline`, which words the run's start from it. */
  worker?: Readonly<{ instance: string }>;
  /** Set when the board stopped answering new feedback on its own and handed the run to a person: why. */
  handedBack?: string;
  /**
   * Set while a running run's worker last said its own background work is still running: its reason, and whether it has stalled, and why (A11-85).
   * `at` is when it said so, `waiting` that the board reads the run as waiting on background work, `waitingOn` the job it named, `until` when it expects the wait to end (A11-236), and `waitText` what the board last read of the events it declared it waits on (A11-245).
   */
  working?: Readonly<{ reason: string; at?: number; idleSince?: number; woke?: unknown; stalled?: boolean; stallReason?: string; waiting?: boolean; waitingOn?: string; until?: number; waitText?: string; waits?: readonly ViewWait[] }>;
  /** Set while a reviewer's verdict on one of the run's pull requests is not posted, and the reason it is not (A11-83). */
  verdictNotPosted?: string;
  /** Set while herdr has refused twice, for the same reason, to start the reviewer of one of the run's pull requests: the pull request and herdr's reason (A11-241). */
  reviewerRefused?: string;
  /** Set while an open pull request of the run is approved and green and nothing has merged it for an hour, or adds the repository's first merge flow (A11-291): the note, under the escalation list's access item. The run reads Needs you for it, and is still watched. Written by `recordMergeNote`. */
  mergeNote?: string;
  /** Set while the run's ticket gained Decisions lines that no round has answered (A11-305): the first-merge-flow note waits, since the pull request is about to change. */
  decisionsPending?: Readonly<{ at: number }>;
  /** Set while a stacked pull request of the run needs its base said: by URL, what is needed (A11-106). */
  retargets?: Readonly<Record<string, string>>;
  /** The blocker branch a run was branched from, and what atomaut has done to keep it on that branch (A11-116). */
  stackBase?: StackBaseRecord;
  /** What the board did about the red checks of each open pull request, by URL: the head it was at, and the line the card shows when the checks were rerun or are named for a person (A11-154). */
  checkHeads?: Readonly<Record<string, CheckHead>>;
  /** What the board did about the merge queue's removals of each open pull request, by URL: the head they were at, and the line the card shows (A11-264). */
  queueHeads?: Readonly<Record<string, QueueHead>>;
  /** The open pull requests the board has stopped rerunning the cancelled runs of, by URL: the head they were at, and the line the card shows (A11-403). */
  cancelledRerunStopped?: Readonly<Record<string, CancelledStop>>;
  /** The commit each open pull request of the run was at when it ended, by URL: what its question or work was about (A11-153). Unset until read. */
  outcomeHeads?: Readonly<Record<string, string>>;
  /** The open pull requests a `needs-human` run ended with changes requested at their head, by URL, with that head: what it stopped on, so a review lifted at that head clears it (A11-258). Unset when none was blocked, or the end could not read them. */
  outcomeBlocks?: Readonly<Record<string, string>>;
  blockAsked?: Readonly<Record<string, string>>;
  /** The pull requests the run opened while it ran, from the hook's record (A11-358). */
  opened?: readonly Readonly<{ repo: string; url: string }>[];
  /** Each open pull request's head now, and whether the newest verdict on it is an approval, by URL, as the last watch read them (A11-153). */
  pullHeads?: Readonly<Record<string, PullHead>>;
}>;

/** An event a worker declared it waits on (A11-245), as the board reads it: a ticket by its key and a pull request by its address name a ticket's run; a fleet job, a CI run and an ask for the person's session name none. */
export type ViewWait = Readonly<{ kind: "ticket"; key: string; until?: "done" | "opened" | "merged" }> | Readonly<{ kind: "file"; path: string }> | Readonly<{ kind: "pullRequest"; url: string }> | Readonly<{ kind: "fleetJob" | "ciRun" | "session" | "fleetLease" | "fleetFree" }>;

/** What of the host a wait to fit is short of, recorded so nothing reads it from the sentence (HEY-338). */
export type WaitOn = "load" | "memory" | "disk";
