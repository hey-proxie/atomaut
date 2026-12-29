/** One ticket's entry on the queue: the fields a run keeps from its queueing to its outcome, and the phase and model choice it runs on. Types only. */
import type { Blocker, PullState, StateMove, Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import type { CancelledStop } from "../../board-view/cancelled-rerun-words.types.ts";
import type { FileRelease } from "../../board-view/file-release.types.ts";
import type { MovedPath, ReplanMove } from "../../board-view/moved-paths.types.ts";
import type { OverlapStackRecord } from "../../board-view/overlap-stack.types.ts";
import type { MergedStep, PlanStep, StepBase } from "../../board-view/plan-steps.types.ts";
import type { BlockerPullDeclared, PartialOverruled, PullDeclared } from "../../board-view/pull-declared.types.ts";
import type { QueueHead } from "../../board-view/queue-head.types.ts";
import type { AfterMergeLine, CheckHead, PullHead, StackBaseRecord, WaitOn } from "../../board-view/view-types-and-filters.ts";
import type { CiHold } from "../../ci-spend/store.types.ts";
import type { PlanHeld } from "../../held-plans/held-plans.types.ts";
import type { OutcomeRun } from "../../outcomes/index.types.ts";
import type { CrashRetry } from "../../outside-calls/crash-retry.types.ts";
import type { FallbackSite, FreshAgent } from "../../outside-calls/fallback-once.types.ts";
import type { PlannedStep } from "../../plan-claims/plan-step-sections.types.ts";
import type { ReviewWait } from "../../review-waits/review-waits.types.ts";
import type { TicketRead } from "../../ticket-source/ticket-read.types.ts";
import type { AutoAnswer } from "../auto-answer-record.types.ts";
import type { StoppedForBlocker } from "../queue-blocker-wait.types.ts";
import type { CapRound, TicketWait } from "../queue-cap.types.ts";
import type { BrokenBlocker, CycleRound } from "../queue-cycle.types.ts";
import type { FindingRounds } from "../queue-finding-rounds.types.ts";
import type { PluginCopy, StoppedForUpdate } from "../queue-pins.types.ts";
import type { RunWorker } from "../queue-run-detail.types.ts";
import type { Standoff } from "../queue-standoff.types.ts";
import type { Learned, PlannedAgainst, TicketChange } from "../queue-ticket-text.types.ts";
import type { ApprovedPull } from "../run-log.types.ts";
import type { Outcome, PullRequest, WorkingNote } from "./run-outcome.types.ts";

export type Phase = "queued" | "starting" | "running" | "finished";

/** A Claude Code safety prompt the pool declined on a run: see {@link Entry.declined}. */
type Declined = Readonly<{ command: string; warning: string; agent?: string; at: number; count: number; told: boolean; lost?: true }>;

export type Entry = Readonly<{
  ticket: Ticket;
  /** The repositories the worker has made worktrees in, as the pool last saw; empty until it chooses. */
  repos: readonly string[];
  model: string;
  effort: string;
  /**
   * The model and effort the ticket is planned with before it is worked, while it still needs its plan. Its next run is a planning run, and the
   * entry is queued again, without this, once the plan is attached.
   */
  plan?: RunChoice;
  /** Its plan was written by a planning run, which decided for the person: the pull request says what it decided. */
  planned?: boolean;
  /**
   * The model and effort its plan was written with, kept when the plan was attached, so a plan that goes stale is written again on the choice the ticket was first planned with (A11-167). A run
   * without it, queued before this was kept, uses the planner's default.
   */
  plannedWith?: RunChoice;
  /**
   * The text of its ticket the run was last briefed with (A11-167): set as a brief is written, and moved to the new text when a change is sent to the live worker. A change in a ticket's
   * description is told from it. Carried through a review round, whose brief says what changed since the last one. A planner's round (round cap, stand-off) is not the worker and leaves it as it is (`plannerRead`).
   */
  briefedAgainst?: TicketRead;
  /** The text of each Decisions entry the board wrote into its ticket for the record alone, such as an arm (HEY-406): no change told from `briefedAgainst` or a plan's stamp counts them (`board-records.ts`). Carried and dropped with those texts. */
  boardRecords?: readonly string[];
  /**
   * The text of its ticket the agent of a planner's round (round cap, stand-off) read (HEY-253): set as that round's brief is written, and moved by a person's answer to it. The plan the round amends is checked and stamped against it
   * (`planReadOf`), and `briefedAgainst` stays the worker's. Carried into a talk session with that round, and into no other round.
   */
  plannerRead?: TicketRead;
  /**
   * What its attached plan says of the text it was planned against, as read from the plan's stamp while the run is queued (A11-167): the board marks the plan stale when the ticket's description no
   * longer has this hash. Unset for a plan with no stamp, which is never read as stale, and until the plan has been read.
   */
  plannedAgainst?: PlannedAgainst;
  /** What a next step or a round keeps of the stamp of the run before it (HEY-444), for the moved paths alone: no plan is read as stale by it. */
  planRead?: Pick<PlannedAgainst, "updatedAt" | "ticketRead" | "told">;
  /** Set on a queued or planning run whose plan is stale (A11-167): the description it was planned against and the one the ticket has now. The run plans again before it is worked. */
  ticketChange?: TicketChange;
  /** The changes to its ticket's description sent to the live worker as a message, in order (A11-167). */
  ticketChanges?: readonly TicketChange[];
  /** What the planner of this queued run was given from its blockers' merged pull requests, by pull request address (A11-167). */
  learned?: Readonly<Record<string, Learned>>;
  /** What each merged pull request of this queued run's blockers declared of its blocker's ticket, by pull request address, once the sweep read its body (A11-206). A merged one not here is not read yet, and holds the run. */
  blockersDeclared?: Readonly<Record<string, BlockerPullDeclared>>;
  /** The merged pull requests of this queued work run's blockers whose findings could not be learned at the last sweep (HEY-409). One here is not read yet, and holds the run. */
  findingsUnread?: readonly string[];
  /** Set on a planning run that replaces a stale plan: the files of that plan, as the board copied them before it detached the plan (A11-167). Dropped once the new plan is attached. */
  previousPlan?: readonly string[];
  /** Set on a planning run queued again because the board refused the plan its last run wrote, which that run was parked on (A11-487): the board's words, which its brief carries. Dropped once a plan is attached. */
  planRefused?: string;
  /** Set on a planning run queued to amend a held plan (HEY-589): what it was held on, why it did not go through and the new Decision lines, which its brief carries. Kept until the ticket is planned. */
  planHeld?: PlanHeld;
  /** The board release that last checked again the refused plan this planning run was parked on (A11-487), kept on the fresh planning run that check queues, so a card is checked once per release. */
  resettledOn?: string;
  /** The addresses of the merged pull requests whose findings the last planning brief of this run gave its planner, so its plan can be held to naming each (A11-167). */
  findingsGiven?: readonly string[];
  /**
   * The batch it is planned in: the tickets one press of Queue planned first, {@link PLAN_BATCH_MAX} at most, which one planning run plans
   * together. While a batch's run is live or parked, every ticket in it holds the run's workspace and pane. Dropped once its plan is attached,
   * on a retry, and when it starts without the rest of its batch.
   */
  batch?: string;
  /** The repository its batch's planner said its work lands in. Unset when it named none, and for a ticket planned alone. */
  plannedRepo?: string;
  /**
   * The repository its project names (`project-repository.ts`): the default for {@link plannedRepo}. Read by the pool while the run is queued, from the project's summary
   * as the tracker holds it, so a summary fixed after the run was queued still reaches it. Unset until read, and when the project names none, which {@link hasNoProjectRepo} says.
   */
  projectRepo?: string;
  /** Set when the run's project was read and names no repository, so it is not read again where the tracker cannot say. Never beside {@link projectRepo}; on disk and over HTTP it is `projectRepo: null` (`queue-store/written-form.ts`). */
  hasNoProjectRepo?: true;
  /**
   * The tickets of its batch its planner said it waits on to merge, rather than stacking on their open pull requests: `wait: "merged"` in the
   * order. Unset when there are none. A retry drops it with {@link plannedRepo}.
   */
  waitMerged?: readonly string[];
  phase: Phase;
  queuedAt: number;
  /** When the board stopped this run at work and queued it again (HEY-276): it starts before the runs of its priority that were only waiting. It counts while it is the entry's `queuedAt`, so a later queueing for another reason ends it. */
  interruptedAt?: number;
  startedAt?: number;
  finishedAt?: number;
  /** The herdr workspace the run's agent is in, while it has one. A finished run that still has one is parked: see {@link park}. */
  workspace?: string;
  /** The herdr pane the run's agent is in, beside its workspace. */
  pane?: string;
  /** The terminal the run's agent was in when the run ended, kept after its workspace and pane are cleared, so a link to it says the run ended (A11-129). */
  lastTerminal?: Readonly<{ workspace: string; pane: string }>;
  /** Seen `working` at least once, so a later `idle` means a finished turn and not a prompt not yet taken. */
  seenWorking?: boolean;
  /** The agent is in a state that needs a person (a dialog, a prompt), as herdr reported it. */
  waiting?: boolean;
  /** The first line of the dialog a waiting agent sits on, when the pool could read one from its pane. Cleared when the run stops waiting (A11-174). */
  prompt?: string;
  /**
   * Set while the run's worker is out of Claude allowance (A11-434): the message it was refused with, when the allowance returns, and when the board first held it. The run reads
   * Waiting: allowance, and is never ended for it, as crashed, failed or for having no outcome. Dropped when its agent works again. `untold`: herdr refused the word that it is back while it waited for the agent (HEY-426).
   */
  allowance?: Readonly<{ text: string; until: number; since: number; untold?: true }>;
  /**
   * Set while the run's pane is at Claude Code's login screen (HEY-120): when the board first held it. The run reads Waiting: Claude login, and is never given a fresh agent or ended for it: the login is the host's, not the run's.
   * Dropped when its agent works again, or when the host's login works again and the run is queued again (`login-restored`).
   */
  loginHeld?: Readonly<{ since: number }>;
  /**
   * The Claude Code safety prompt the pool last answered No to on this run (A11-174): the command it asked about, its warning, the subagent that raised it (absent for the main agent, A11-209), when, how many the run has had
   * answered (bounded), whether the agent has been told yet (herdr refuses a message to an agent that still reads blocked), and whether it was logged as never told (`lost`, HEY-426). Dropped when the run ends.
   */
  declined?: Declined;
  outcome?: Outcome;
  tokens?: Readonly<{ input: number; output: number }>;
  /**
   * The run's outcome record so far (A11-430, `outcomes/outcome-record.ts`): when it first started and how each of its rounds ended, with the tokens each spent. Each round's end adds one and appends
   * the run's record to the outcome log. A review round, a talk session and a retried review round carry it, as the same run in the same session; any other retry starts a fresh worker, and so a fresh run without it.
   */
  outcomeRun?: OutcomeRun;
  /**
   * The state the board moved the ticket out of when a run started it, and the one it moved it to: the record the board puts the ticket back by
   * when the run ends without a pull request. Kept until it is put back, so it survives a restart and a retry. See {@link recordMove}.
   */
  movedFrom?: StateMove;
  /**
   * The ticket that this run's ticket was filed as on the board that owns its repository (HEY-138, HEY-318), written as soon as that board answers: a move whose later steps failed is finished from it, and files nothing a second time.
   * `progress` names the steps that then closed the ticket here, and the state the state step left it in, so that none of them is done twice.
   */
  refiled?: Readonly<{ key: string; url: string; board: string; repo: string; movedTo: string; byBoard?: true; progress?: Readonly<{ done: readonly string[]; state?: string }> }>;
  /** The ticket's state type in the tracker once the run has finished, as last read. */
  trackerState?: string;
  /** The state of each of the ticket's pull requests by URL once the run has finished, as last read: a run whose pull requests merged is done. */
  pullStates?: Readonly<Record<string, PullState>>;
  /**
   * What remains of the ticket, when the worker declared its pull requests partial (A11-92). The board does not complete the ticket on their merge. Kept
   * through a review round, whose `reviewed` outcome does not say it, and dropped by a retry, which starts a fresh worker.
   */
  partial?: string;
  /**
   * What the run's merged pull requests declared of the ticket in their bodies (A11-181), recorded once, when the board read them: `closes`, `partial` or `none`. A merged pull request's own declaration decides
   * over the outcome's `partial` (see {@link recordDeclared}). A run with a `partial` and no `declared` is not acted on at its merge: the board has not yet checked the words it would act on. Dropped when a run ends again.
   */
  declared?: PullDeclared;
  /** Set on a finished run whose merged pull requests' bodies could not be read, or are overdue (HEY-408): the merge's time in milliseconds, and why in one line. The run reads Needs you. Written by `recordDeclarationUnread`, dropped once the bodies are read. */
  declarationUnread?: Readonly<{ since: number; why: string }>;
  /** Set when the declaration overruled the outcome's `partial` (A11-181): the outcome's own words, and the declaration the board followed. The card names both. */
  partialOverruled?: PartialOverruled;
  /**
   * The plan steps of this ticket whose pull requests merged, in order, each with the pull requests that finished it (A11-168): set on the run the board queued for the next
   * step ({@link nextStepRun}), and carried through its review, talk and check rounds, so each step's run knows which it is on. Unset on a run that is the first step, or no step.
   */
  steps?: readonly MergedStep[];
  /**
   * The work that merged before this run and what the last run declared remained (HEY-225): set on the run a person's Queue started for a merged partial run that names no step the board can count, on the next pass of a repeating step (HEY-301) and on a further part of a step (HEY-353), so its brief says what already merged and what to build. Carried
   * through the run's rounds, and replaced by the next run's own outcome.
   */
  continues?: Continues;
  /**
   * The open pull request of the step before this run's, which the run is stacked on (A11-557): set on the run the board queued for the next step while the earlier step's pull request was still in review, and carried through
   * its rounds. Its branch is the one the run's own worktree is made from; its pull request is the one this run's is based on, until it merges (`merged`). Unset on a run that is not stacked on a step of its own ticket.
   */
  stepBase?: StepBase;
  /**
   * The ticket's After-merge lines, wherever it writes them (HEY-549), each with who runs it, recorded once when the run's pull requests merged and the board posted them on the ticket (A11-173):
   * the board's "After-merge checks" list reads them, and a row leaves with its run. Unset until recorded, and never recorded empty.
   */
  afterMerge?: readonly AfterMergeLine[];
  /** Set while the board has posted, or is posting, the run's {@link afterMerge} lines as a comment on the ticket; cleared again when the post fails, so the next sweep tries again (A11-173). */
  afterMergePosted?: boolean;
  /** Set on a run that was old when the board first read After-merge lines wherever a ticket writes them (HEY-549): nothing is listed, posted or started for it. */
  afterMergePassedOver?: boolean;
  /**
   * How many numbered steps the ticket's plan has, read from the plan file once, when a partial pull request merged with a declaration that gives no `of <M>` and the run's
   * record gives none either (A11-173). 0 is recorded too, so a plan with no numbered steps is not read again. Carried to the run queued for the next step.
   */
  planSteps?: number;
  /**
   * The numbered steps of the ticket's plan with their titles, read from the plan files when the run starts (A11-219): what the run detail lists as what the run will do. Unset for a run with no plan or a plan
   * with no numbered steps. Not `steps`, which is the merged ones, nor `planSteps`, which is a count. Read again at every start, so it is not carried to the next round.
   */
  plannedSteps?: readonly PlannedStep[];
  /**
   * The plan step the run is on (A11-219): the board's own step for a multi-pull-request plan when the run starts, then the number the worker writes as `currentStep` in its outcome file as it moves on, as it wrote
   * it (it may be past the last planned step). Unset until there is one.
   */
  currentStep?: number;
  /** Where the run ran, recorded when it started (A11-219). Unset on a run that started before it was recorded. */
  worker?: RunWorker;
  /**
   * Set once the board has acted on the ticket for a merged pull request its body did not complete (A11-92): it completed the ticket, or found it
   * already finished, or its team has no completed state to move it to, which the log says once.
   */
  closedByBoard?: boolean;
  /**
   * Set to `person` once the tracker said a person moved the ticket to its completed state while the run's work was partial (A11-178): the person's move wins, so the board does not undo it,
   * does not ask the tracker again, and reads the run as Completed. Dropped with the run's other state when the run is queued again.
   */
  completedBy?: "person";
  /**
   * Why the board could not put back a ticket the tracker's integration completed while the run's work was partial (A11-178): the card says it and flags the run, and the next sweep tries again.
   * Cleared once the ticket is put back, or a person is found to have completed it.
   */
  reopenFailure?: string;
  /** The tickets that block this one, as last read while it is queued; unset until the tracker has been asked. */
  blockers?: readonly Blocker[];
  /** When `blockers` was last read from the tracker (the pool's clock, A11-364): the age of what the board knows. A read older than `BLOCKERS_MAX_AGE_MS` is read again before the run starts. */
  blockersReadAt?: number;
  /** Why the last read of `blockers` failed, and when the board asks again (A11-364). Holds the run only while its blockers are unread or too old to start on; cleared by the next read. */
  blockersFailure?: Readonly<{ error: string; retryAt: number }>;
  /**
   * The repository-prefixed paths its plan says its work touches (`repo:path`, `overlap.ts`), as last read while it is queued. Unset until the
   * plan has been read; empty when the plan declares none. A run's footprint, with the files of its open pull requests, is what a run waits on
   * ({@link overlapWait}).
   */
  paths?: readonly string[];
  /** The paths its ticket's Region names (`region-claims.ts`), as last read while it is queued or live; see `ViewEntry`. A queued run with no plan paths and no pull request claims them. */
  regionPaths?: readonly string[];
  /** The files its repositories declare generated, as `<repo>:<path>` (A11-558), stamped on the run by each pass from the board's last read of the declarations; see `ViewEntry`. */
  generated?: readonly string[];
  /** The paths this run claims that a merged pull request moved, stamped on the run by each pass from the board's last read of its clones (HEY-444); see `ViewEntry`. */
  movedPaths?: readonly MovedPath[];
  /** The moves a re-plan was queued with; see `ViewEntry`. */
  movedFor?: readonly ReplanMove[];
  /** The moves, as `<repo>:<path>@<commit>`, that the plan now being written was or had been told of: its stamp lists them. Dropped once it is stamped. */
  movedTold?: readonly string[];
  /** The board's `tickets.neverHold` entries (HEY-319), stamped on the run by each pass; see `ViewEntry`. */
  neverHold?: readonly string[];
  /** The run this one was started stacked on because their files overlap (A11-374); see `OverlapStackRecord`. */
  overlapStack?: OverlapStackRecord;
  /** The commit this run's own branch is at on the remote of its repository, once the board read it pushed (A11-374); see `ViewEntry`. */
  pushed?: Readonly<{ repo: string; head: string }>;
  /** The files this run's worktree has committed beyond its repository's default branch, as `<repo>:<path>`, while it has no pull request (A11-452); see `ViewEntry`. Unset until read, and when the worktree cannot be read; empty when it was read and holds no commit (A11-533). */
  committedFiles?: readonly string[];
  /**
   * The conflict rounds the board started on each pull request, by URL (A11-374). A conflict round answers no review, so it is not one of the board's own rounds (`rounds`) and the cap does not count it; this count is what the 4th
   * and later round of a pull request names the pull requests it keeps colliding with. Carried to the next round.
   */
  conflictRounds?: Readonly<Record<string, number>>;
  /** The commit each pull request's base was at when its last conflict round was started, by URL (A11-374): a conflict at the same base is the worker's own failure to resolve it, and counts toward the cap. Carried to the next round. */
  conflictBase?: Readonly<Record<string, string>>;
  /**
   * The paths each step section of its plan lists, by step number (A11-175), read with {@link paths} and only when a section lists any. A run on step N holds step N's, not the whole plan's
   * (`footprintOf`); a step whose section lists none is not in it. Carried to the run queued for the next step.
   */
  stepPaths?: Readonly<Record<string, readonly string[]>>;
  /**
   * Why its plan could not be downloaded on the last pass (A11-125): the run is held, and the board asks again on every pass. Set by
   * `recordPathsFailure`, and cleared once the plan is read.
   */
  pathsFailure?: string;
  /** When the board asks for the plan again after `pathsFailure` (the pool's clock, A11-364). Set and cleared with it. */
  pathsRetryAt?: number;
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
  /**
   * Set on a queued review round or talk session that a working agent in another workspace holds back, because that agent holds the run's Claude session or its herdr
   * name (A11-154): what the board says it waits for. Cleared when the agent ends, and when the run starts.
   */
  sessionWait?: string;
  /** Set on a queued run that does not fit the host now (HEY-143): why it waits, in full and in a few words. Every pass asks again. */
  fitWait?: Readonly<{ wait: string; brief: string; on?: WaitOn; givesWay?: true }>;
  /** Set on a review round or talk session started after the board closed the leftover of an earlier session beside it: what it closed. Dropped when the run ends. */
  sessionNote?: string;
  /** The Claude session the run's worker used, saved when the run ended, so a review run can resume the worker that wrote the code. */
  session?: string;
  /** Set on a review run: the pull requests a person approved, which the run marks ready and sees through their review. See {@link approve}. */
  review?: readonly PullRequest[];
  /** Set on a review round the board started on its own: the new feedback it answers. See {@link feedbackRound}. */
  feedback?: string;
  /** Set on a review round a person asked for with Respond to review: it answers the pull requests' current feedback. See {@link respond}. */
  asked?: boolean;
  /** Set on a review round that answers a change of the ticket's Decisions, one the board started for it (A11-305) or one already waiting when they changed (HEY-135): it makes the pull requests meet the new lines, or replies quoting why they already do, and it waits ahead of the queued runs. See {@link decisionsRound}. */
  decisions?: boolean;
  /** The first line of the Decisions a round already queued gained (HEY-305): no `round` event names it, so a round dropped unstarted says it from here. */
  decisionsAsked?: string;
  /** Set on a queued review round while the pool's last look has every open pull request of it approved (HEY-325): the round goes ahead of the new tickets of its priority (`approvedRoundsAhead`). */
  approvedPulls?: true;
  /** Set on a finished run whose Decisions round ended with no worker, because the reviewer approved these heads after reading the decision (HEY-325): the card says so. A round of the run drops it. */
  decisionsSettled?: Readonly<{ pulls: readonly ApprovedPull[] }>;
  /**
   * Set on a finished run whose ticket's Decisions gained lines that no round has answered yet (A11-305): when the board noticed, and the lines. The first-merge-flow card waits while it is set, since the pull request is about to change. A round
   * of the run drops it (a round is built from the fields it names), and so does a ticket whose Decisions read as the run was briefed with again.
   */
  decisionsPending?: Readonly<{ at: number; added: readonly string[] }>;
  /**
   * A person opened this run's saved session to talk to its agent (a draft they have a problem with, or a planner's question they will answer). The run
   * starts again in the same session, with a prompt that says a person is here, and ends as any run does.
   */
  talk?: boolean;
  /** The finished run a talk session replaced, which goes back on the board when the session cannot start. */
  talkFrom?: Omit<Entry, "talkFrom">;

  /** Set on an asked round for a run the board handed back at its cap for a conflict: the conflict lines, which the round merges the base in for. */
  conflict?: string;
  /**
   * Set when a person started the run anyway, past the overlap it was Blocked on (A11-125): the run it overlapped, its first open pull request's number,
   * and the path both touch (null while that run's files are not read yet). The run no longer waits on that overlap, and the board says so for as
   * long as the run is on the board. Kept through a start, a finish and a retry, and carried by a review round.
   */
  overlapOverride?: Readonly<{ holder: string; pull: string | null; path: string | null; at: number }>;
  /** Set on a queued run held by a blocker or by the files of another run: the ticket it waits on and when the board first saw it wait on that one (A11-298). See {@link recordWaits}. */
  waitSince?: Readonly<{ on: string; since: number }>;
  /** Set on a queued run that waits on overlap, or is held by a reservation (A11-556): when the board first saw it wait that way, whichever run it waited on. It is kept while the run keeps waiting, so a change of holder does not restart it. See {@link recordReservations}. */
  overlapSince?: number;
  /** Set on a queued run once it has waited on overlap for `tickets.overlapReserveMinutes` (A11-556): when. From then on it holds a reservation on its files, which holds back the newer queued runs that overlap them (`reservedBy`). */
  reservedSince?: number;
  /** Set beside `overlapSince` (HEY-297): the repository-prefixed paths of its claim the run has waited on in this wait, a list that only grows. Its reservation covers these alone (`reservedBy`). */
  waitedPaths?: readonly string[];
  /** Set beside `overlapSince` while a wait of the run names no file (a repository-wide claim, or a pull request whose files are unread): its reservation then covers its whole claim (HEY-297). */
  waitedUnnamed?: true;
  /** How many rounds the board has started on its own since a person last approved: at most {@link MAX_FEEDBACK_ROUNDS}. */
  rounds?: number;
  /** The rounds the board started on each blocking finding of its reviews since a person last approved or asked (HEY-83, `queue-finding-rounds.ts`). Carried through every round; a person's Approve and Respond to review drop it, as they do `rounds`. */
  findingRounds?: FindingRounds;
  /** Set when the board stopped answering new feedback on its own and handed the run to a person: why. A person's Approve clears it. */
  handedBack?: string;
  /**
   * Set while herdr has refused twice, for the same reason, to start the reviewer of one of the run's pull requests (A11-241): the pull request and herdr's reason. The run reads Needs you for it.
   * Cleared once no pull request of the run is refused twice. Written by `recordReviewerRefusal`.
   */
  reviewerRefused?: string;
  /** Set while an open pull request of the run is approved and green and nothing has merged it for an hour, or adds the repository's first merge flow (A11-291): the note, under the escalation list's access item. The run reads Needs you for it, and is still watched. Written by `recordMergeNote`. */
  mergeNote?: string;
  /** Set once a publish run posted its pull requests: the first message's web address, or null when it gave none, and when. */
  published?: Readonly<{ link: string | null; at: number }>;
  /** Set while a running run's worker last said its background work is still running: see {@link WorkingNote}. Dropped when the run ends. */
  working?: WorkingNote;
  /** The waits the run declared over each pull request's standing review, counted (HEY-495): kept when a fresh agent takes the run, dropped by a round built afresh. */
  reviewWaits?: Readonly<Record<string, ReviewWait>>;
  /** The version of atomaut the run's hooks and commands were written for, when it is known (A11-169). See {@link ToolPin}. */
  toolVersion?: string;
  /** The version folder those hooks and commands name; the folder is kept while this run holds a workspace. */
  toolRoot?: string;
  /** The conventions plugins' installs the run's session was started with. Best effort: absent when the install record could not be read. */
  pluginCopy?: readonly PluginCopy[];
  /** Set when a breaking update stopped this run and queued it again; its round resumes the same session on the new version. */
  stoppedForUpdate?: StoppedForUpdate;
  /** Set when its worker declared a wait on other tickets and the board stopped the run and queued it again behind them (A11-272); its round resumes the same session once they are done. */
  stoppedForBlocker?: StoppedForBlocker;
  /** Set when the board held this run at the host's expired Claude login and queued it again once the login worked (HEY-120); its round resumes the same session. */
  stoppedForLogin?: Readonly<{ at: number }>;
  /** When the run first started (A11-261): its CI figures count the workflow runs created from then on, and a review round carries it, so every push of the run is counted. A retry builds the entry afresh and starts the count again. */
  ciSince?: number;
  /** Set on a run the board stopped and queued again because its ticket's CI passed twice its budget (A11-261): why, and how many board passes have gone by. The queued run is held back until two have, and its brief carries the reason. Dropped when the round starts. */
  ciHold?: CiHold;
  /** Set on a finished run whose ticket's CI passed twice its budget (A11-261): the reason, for the brief of its next round, which is neither stopped nor held for it. Carried by a round, and dropped when the round starts. */
  ciTold?: string;
  /** Set when the board took this run's live pane back after a restart, or after it had marked the run crashed (A11-240): the card says so. A retry or a review round, which build the entry afresh, drop it. */
  readopted?: Readopted;
  /** Set on a run a restart lost, when it was queued again (A11-240): the run is queued again once, so a second loss in the same chain ends it. A retry or a review round, which build the entry afresh, drop it. */
  lostInRestart?: Readonly<{ at: number }>;
  /**
   * The automatic fallbacks the board has taken for this ticket instead of parking it for a person, by site (A11-490): each is taken once. Carried by every requeue the board makes, so its rounds and fresh agents share it; a
   * person's Retry drops it, so their Retry gets each fallback again.
   */
  fallbacks?: readonly FallbackSite[];
  /** Set on a run the board stopped and queued again with a fresh agent, as a fallback instead of parking it (A11-490): why, and when. Its brief says so when that start is the one queued then (`replacedThisStart`). */
  freshAgent?: FreshAgent;
  /** Set on a run that crashed on a transient network error and the board will start again by itself, and on the run queued again for it (A11-345): how many automatic retries it has had, and when the next may start. A person's retry, which builds the entry afresh, drops it. */
  crashRetry?: CrashRetry;
  /**
   * When the board first saw a running run's agent idle at a prompt with no outcome but a `working` note (A11-279): its idle clock, which the board resumes it on after ten minutes. Dropped when it is seen working, or
   * waiting, and when the run ends.
   */
  idleSince?: number;
  /** Set while the idle watch's last read of an idle run, its transcript or its pane, showed background work running (HEY-5, HEY-126): the run waits on it, so `needs_attention` does not list it as idle. Dropped with `idleSince`. */
  idleBackground?: true;
  /** The board's last resume prompt to this running run (A11-279), which its card says: see {@link ResumeNote}. Dropped once the run writes an outcome after it, and when the run ends. */
  resume?: ResumeNote;
  /** Set while a re-review at an unchanged head stays not convinced (A11-290): see {@link Standoff}. Carried through every round, and dropped when the pull request's head moves on. */
  standoff?: Standoff;
  /** Set on the review round that starts as the planner for a run at the board's round cap (A11-343): see {@link CapRound}. Dropped when the planner's round is decided. */
  capRound?: CapRound;
  /** How many times the board has asked the planner about this run at its round cap (A11-343), and how many rounds it started that counted toward no cap. Both are bounded ({@link MAX_CAP_PLANS}, `MAX_FEEDBACK_ROUNDS`), so a dispute cannot go on for ever. Carried through every round. */
  capPlans?: number;
  freeRounds?: number;
  /** Set on a finished run the planner marked as waiting on another ticket (A11-343): see {@link TicketWait}. The run reads Waiting, and is dropped from the wait when that ticket's pull request merges. */
  waitingOnTicket?: TicketWait;
  /** Set on the run that is the planner's round for a wait cycle of blockers alone (A11-497): see {@link CycleRound}. The round replaced a queued run, which goes back on the queue when the round is decided. */
  cycleRound?: CycleRound;
  /** The blockers this run no longer waits on, because the planner broke a wait cycle at them (A11-497): see {@link BrokenBlocker}. The tracker still lists them. Carried through every rebuild of the entry, so the cycle does not form again. */
  brokenBlockers?: readonly BrokenBlocker[];
  /** Set when the answerer answered this run's question from what is written down, instead of parking it for a person (A11-438): see {@link AutoAnswer}. The same question is never answered automatically twice while it is set; a round that builds the entry afresh drops it. */
  autoAnswer?: AutoAnswer;
  /** The ticket's description as of the last decision of a person the answerer heard, so each counts once (HEY-52). */
  decisionsHeard?: string;
}>;

/**
 * The board sent a running run the resume prompt (A11-279): when, and why, after a restart or after its agent sat idle since `idleSince`; `refused` is herdr's reason when it would not take the prompt, which the card
 * says in its place. `restart` is set when the run waited on a background command that a boot or a herdr restart ended: which one, and when the board read it (HEY-398). `environment` is set when the pane had lost the run's environment (A11-279): `restored` when the board started the run again with it, `missing` when it could not.
 */
export type ResumeNote = Readonly<{ at: number; after: "restart" | "idle"; idleSince?: number; refused?: string; environment?: "restored" | "missing"; restart?: Readonly<{ by: "boot" | "herdr"; at: number }> }>;

/** How the board took a live pane back (A11-240): a run caught `starting` by a restart, or one it had marked crashed whose worker was found working, and why it had been crashed. */
type Readopted = Readonly<{ at: number; from: "starting" }> | Readonly<{ at: number; from: "crashed"; reason: string }>;

export type RunChoice = Readonly<{ model: string; effort: string }>;

/** The work a continuation run follows (HEY-225): the pull requests that merged, and the words of the `Partial` declaration that said what remains. `part` is set on a further part of that step of the plan (HEY-353), whose `prs` are every part merged so far. */
export type Continues = Readonly<{ prs: readonly string[]; remains: string; part?: PlanStep }>;
