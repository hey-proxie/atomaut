/** Part of a queue entry (`../queue-entry.types.ts`): the run's pull requests and steps: their states, what they declare, what is left after the merge, and who completed the ticket. Types only. */
import type { PullState } from "../../../../plugins/contracts/tracker-records.types.ts";
import type { PartialOverruled, PullDeclared } from "../../../board-view/pull-requests/pull-declared.types.ts";
import type { MergedStep, PlanStep, StepBase } from "../../../board-view/steps/plan-steps.types.ts";
import type { AfterMergeLine } from "../../../board-view/view-types-and-filters.ts";
import type { PlannedStep } from "../../../plan-claims/plan-step-sections.types.ts";
import type { RunWorker } from "../../steps/queue-run-detail.types.ts";

/** The work a continuation run follows (HEY-225): the pull requests that merged, and the words of the `Partial` declaration that said what remains. `part` is set on a further part of that step of the plan (HEY-353), whose `prs` are every part merged so far. */
export type Continues = Readonly<{ prs: readonly string[]; remains: string; part?: PlanStep }>;

/** The fields of a queue entry for the run's pull requests and steps: their states, what they declare, what is left after the merge, and who completed the ticket. */
export type EntryPulls = Readonly<{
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
}>;
