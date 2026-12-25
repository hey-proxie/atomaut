/** A step of the plan, numbered from 1, out of the plan's `of` steps. */
export type PlanStep = Readonly<{ step: number; of: number }>;

/** A step of the plan's record, and whether the board counted it (A11-173). */
export type StepRecord = PlanStep & Readonly<{ counted?: true }>;

/**
 * A step whose pull requests merged: the step, the web address of each pull request that finished it, and `counted` when the board counted the step because the declaration did not name it (A11-173). `cleared` is set when
 * the run that merged it had ended `needs-human`: its merge cleared the blocker it asked about, and the next step's card says so (A11-258).
 */
export type MergedStep = StepRecord & Readonly<{ prs: readonly string[]; cleared?: true; open?: true }>;

/**
 * The open pull request of the step before a run, which the run is stacked on (A11-557): the step it finished, the repository and web address of its pull request, its branch, and the commit that branch was at when the next step was queued
 * (`head`, null when unread). `started` is set when a worker of the step was started and the run queued again: its worktree is on its own branch. `ended` is set once the pull request merged or closed: the run's own pull request is then moved to the default branch, and the run no longer counts toward the stack's depth.
 * `changesRequested` is set while the sweep reads the pull request with changes requested at its head, naming that head (A11-557): the run is paused, and `answered` is set once the board started the round that answers that head, so one head is answered once.
 */
export type StepBase = Readonly<{ step: number; repo: string; url: string; branch: string; head: string | null; started?: true; ended?: "merged" | "closed"; changesRequested?: StepReview }>;

/** The review that holds the run above a step: the head of the step's pull request that changes were requested at, and whether the board started the round that answers it. */
export type StepReview = Readonly<{ head: string; answered?: true }>;

/** A pass of a repeating step: which pass, of which step of the plan. */
export type RepeatingStep = Readonly<{ pass: number; step: number }>;

/** The steps a declaration says remain: they run `from` through `to`, in a plan of `of` steps when the words give it. */
export type RemainingRange = Readonly<{ from: number; to: number; of: number | null }>;

/** The fields of a run that say which step of its plan it is on (A11-175): what it declared, the steps merged before it, and the paths the plan's step sections list. */
export type StepFields = Readonly<{ partial?: string; continues?: Readonly<{ remains: string; part?: PlanStep }>; steps?: readonly MergedStep[]; stepPaths?: Readonly<Record<string, readonly string[]>> }>;

/** What a merged partial pull request leads to: the next step to queue, `counted` when the board counted the step the declaration finished; why nothing is queued, worded for the card; the pass of a repeating step it was, after which the plan stays where it is; or the step `again` to queue, which the merged pull requests were only a part of (HEY-353). */
export type AfterMerge = Readonly<{ next: PlanStep & Readonly<{ counted?: true }> } | { stalled: string } | { repeats: RepeatingStep } | { again: PlanStep }>;

/** A step of the plan's record as the sweep reads it: its number and, when the record has them, the pull requests it merged on and whether it is still open (A11-557). */
export type RecordedStep = PlanStep & Partial<Pick<MergedStep, "prs" | "open">>;

/** What merged pull requests declared: the `Partial:` words, and the step their `Part-of:` line names, when they have one. */
export type MergedDeclaration = Readonly<{ partial: string; part: PlanStep | undefined }>;

/** A step of the plan's record as a card words it: the pull requests and `cleared` are what a card of a step that cleared a blocker adds (A11-258). */
export type StepOnCard = StepRecord & Partial<Pick<MergedStep, "prs" | "cleared" | "open">>;

/** A run's pass of a repeating step, with the words that name it. */
export type RunPass = RepeatingStep & Readonly<{ words: string }>;

/** What the board reads of a merged partial declaration once its step is named: the declaration, the steps merged so far, and the plan size. */
export type FinishedStepFacts = Readonly<{ partial: string; said: string; last: number; size: number; planSteps: number | undefined }>;

/** The step a declaration names beyond the plan, its plan size, and whether the board counted it. */
export type BeyondPlanFacts = Readonly<{ step: number; size: number; counted: boolean }>;
