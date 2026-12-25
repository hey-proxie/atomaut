import type { closurePlan } from "./close-rows-for-merged-pr/closure-plan.ts";
import type { ClosesNonePlan, ClosureBasis } from "./close-rows-for-merged-pr/closure-plan.types.ts";
import type { Refusal, SettleOutcome } from "./settle-closed-status.types.ts";
import type { LabelledRow, LeftoverRow, OwedAnswer } from "./index.types.ts";

/** The repository and the pull request number, both as the command line gives them. */
export type RepositoryAndNumber = { repo: string; number: string; };

/** The rows a closure plan names: to close, already closed, skipped, owing an answer, and unreadable. */
export type ClosurePlanRows = { close: LabelledRow[]; already: LabelledRow[]; skip?: LabelledRow[]; owed?: OwedAnswer[]; unreadable?: number[]; };

/** Where a closure lands: the pull request as its repository names it, the merge's commit, the repository the rows are in, and whose word the closure is made on. */
export type ClosureContext = { prNumber: string; sha: string; repo: string; basis?: ClosureBasis; };

/** The options `closeOneRow` takes: the pull request, its merge, the repository, the sessions still owing an answer, and the basis. */
export type CloseOneOptions = { prNumber: string; sha: string; repo: string; owedBy?: string[]; basis?: ClosureBasis; };

/** The options `stripClaimLabels` takes: the repository the row is claimed in, and the log prefix. */
export type StripClaimLabelsOptions = { repo: string; logPrefix?: string; };

/** The close, strip and settle effects a closure plan performs, each of which reaches GitHub when live. */
export type ClosureEffects = {
  closeOne: (rowNumber: number, given: CloseOneOptions) => boolean;
  strip: (rowNumber: number, labels: string[], options: StripClaimLabelsOptions) => void;
  settle: (rowNumber: number) => SettleOutcome;
};

/** One step of a closure: the owed answers, the context, the effects, and the refusals not yet settled. */
export type ClosureStep = { owed: OwedAnswer[]; ctx: ClosureContext; effects: ClosureEffects; unsettled: Refusal[]; };

/** What a closure reports: the rows that failed, the refusals not settled, the rows skipped, and the owed answers. */
export type ClosureResult = { failed: number[]; unsettled: Refusal[]; skipped: number[]; owed: OwedAnswer[]; };

/** An issue as the merged pull request's closing references read it. */
export type IssueFact = { number: number; state: string; labels?: string[]; reopenedAt?: string | null; };

/** The facts a merged pull request's plan is made on. */
export type PlanInput = { issues: IssueFact[]; prMergedAt: string | null; prBody: string; headRefName: string | null; repo: string; number: string; };

/** The planned closure of one merged pull request: its plan, its basis, its declared and unreadable rows, and the leftover a `Closes: none` named. */
export type PlannedPr = { plan: ReturnType<typeof closurePlan> & { unreadable?: number[]; }; basis: ClosureBasis; declared: number[]; unreadable: number[]; leftover: LeftoverRow | undefined; };

/** The merged PR's facts a `Closes: none` reading is made on: when it merged, its body and branch, its repository and its number. */
export type ClosesNoneFacts = { prMergedAt: string | null; prBody: string | null | undefined; headRefName: string | null | undefined; repo: string; number: string; };

/** What a `Closes: none` that names the PR's own row leaves to close: the plan, its leftover row, and the rows it could not read. */
export type ClosesNoneReading = { plan: Extract<ClosesNonePlan, { kind: "plan"; }>["plan"]; leftover: LeftoverRow; unreadable: number[]; };

/** The facts of a merged pull request that names no row to close. */
export type UndeclaredPrFacts = { number: string; prRef: string; sha: string; headRefName: string | null; prBody: string; };

/** What the close exit needs: the planned closure, the PR's reference, its merge commit and its merge instant. */
export type ClosureExitInput = { planned: PlannedPr; prRef: string; sha: string; prMergedAt: string | null; };

/** The tail of a close: the rows closed, the PR's reference and merge instant, the leftover a `Closes: none` named, and the exit the close earned. */
export type VerifyRowsTail = { closed: number[]; prRef: string; mergedAt: string | null; leftover: LeftoverRow | undefined; code: number; };

/** A body's plan as it is announced: whose word it is, the declared rows, and the declared rows that could not be read. */
export type BodyPlanFacts = { basis: ClosureBasis; declared: number[]; unreadable: number[]; };

/** A declared row as the lookup reads it: its number, state, labels and the last reopen. */
export type DeclaredRowReading = { number: number; state: string; labels: string[]; reopenedAt: string | null; };

/** What one closed row's line is made of: the pull request, its merge, the repository, the sentence, and the basis. */
export type CloseAndSayInput = { rowNumber: number; prNumber: string; sha: string; repo: string; sentence: string; basis: ClosureBasis; };

/** The failure of a child process that ran the board command: its standard error, its standard output, and its message. */
export type ExecFailure = { stderr?: string; stdout?: string; message: string; };

/** The rows `closeOpenRows` closes, the rows that could not be read, and the step the closure runs in. */
export type CloseOpenRowsInput = { close: LabelledRow[]; unreadable: number[]; step: ClosureStep; };
