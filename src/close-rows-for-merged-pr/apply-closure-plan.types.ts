import type { CloseOneOptions, StripClaimLabelsOptions } from "../close-rows-for-merged-pr.types.ts";
import type { LabelledRow, OwedAnswer } from "../index.types.ts";
import type { Refusal, SettleOutcome } from "../settle-closed-status.types.ts";
import type { ClosureBasis } from "./closure-plan.types.ts";

/** The rows a closure plan names: to close, already closed, skipped, owing an answer, and unreadable. */
export type ClosurePlanRows = { close: LabelledRow[]; already: LabelledRow[]; skip?: LabelledRow[]; owed?: OwedAnswer[]; unreadable?: number[]; };

/** Where a closure lands: the pull request as its repository names it, the merge's commit, the repository the rows are in, and whose word the closure is made on. */
export type ClosureContext = { prNumber: string; sha: string; repo: string; basis?: ClosureBasis; };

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

/** The rows `closeOpenRows` closes, the rows that could not be read, and the step the closure runs in. */
export type CloseOpenRowsInput = { close: LabelledRow[]; unreadable: number[]; step: ClosureStep; };
