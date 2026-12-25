/** Whose word a closure is made on: GitHub's own resolution, the body's `Closes #N` lines (#2822), or a `Closes: none` that names its own row (agent-org#750). */
export type ClosureBasis = "github" | "body" | "closes-none";

/** An issue as GitHub resolved it for a merged pull request: its number, state, labels and the last time it was reopened */
export type PlannedIssue = { number: number; state: string; labels?: string[]; reopenedAt?: string | null; };

/** A row as it is read for a plan: its number, state, labels and the last time it was reopened */
export type ReadRow = { number: number; state: string; labels: string[]; reopenedAt: string | null; };

/** Reads one row by its number, `null` when it cannot be read */
export type RowReader = (rowNumber: number) => ReadRow | null;

/** Asks whether a number is a pull request */
export type IsPullRequest = (rowNumber: number) => boolean;

/** A row with its labels, as a plan keeps it */
export type LabelledRow = { number: number; labels: string[]; };

/** A row with the session that still owes it an answer */
export type OwedAnswer = { number: number; session: string; };

/** The options of a closure plan: the time the pull request merged */
export type ClosurePlanOptions = { prMergedAt?: string | null; };

/** An issue that may have been reopened, and when */
export type ReopenedAt = { reopenedAt?: string | null; };

/** An issue with optional labels, as it is read before it is labelled */
export type LabelledIssue = { number: number; labels?: string[]; };

/** What to do with each row a merged pull request resolves to */
export type ClosurePlan = {
  close: LabelledRow[]; already: LabelledRow[];
  skip: LabelledRow[]; none: boolean;
  owed: OwedAnswer[];
};

/** A closure plan that also names the declared rows it could not read */
export type ClosurePlanWithUnreadable = ClosurePlan & { unreadable?: number[]; };

/** The inputs of a merged pull request's plan: its issues, merge time and body */
export type MergedPrPlanInput = {
  issues: PlannedIssue[];
  prMergedAt: string | null; prBody: string;
};

/** The plan for a merged pull request, its basis, the declared rows and the unreadable ones */
export type MergedPrPlan = {
  plan: ClosurePlanWithUnreadable; basis: "github" | "body";
  declared: number[]; unreadable: number[];
};

/** The inputs of a plan made from the body's declared rows */
export type BodyPlanInput = { prMergedAt: string | null; declared: number[]; lookupRow: RowReader; };

/** The plan made from the body's declared rows, which always names its basis as `body` */
export type BodyPlan = {
  plan: ClosurePlanWithUnreadable; basis: "body";
  declared: number[]; unreadable: number[];
};

/** The row a `Closes: none` line names as its own, and the reason it gives */
export type OwnRow = { number: number; reason: string; };

/** The inputs of a `Closes: none` declaration: the merged pull request and its two repositories */
export type ClosesNoneInput = {
  prMergedAt: string | null; prBody: string | null | undefined; headRefName: string | null | undefined; prRepo: string; rowsRepo: string;
};

/** The inputs of finding the row a `Closes: none` names as its own */
export type OwnRowInput = { body: string | null | undefined; headRefName: string | null | undefined; prRepo: string; rowsRepo: string; };

/** The inputs of checking whether a reason names the branch's own row */
export type NamesOwnRowInput = { reason: string; own: number; prRepo: string; rowsRepo: string; };

/** What a `Closes: none` leads to: no row, an unclaimed row, a pull request, or a plan */
export type ClosesNonePlan =
  | { kind: "none" }
  | { kind: "unclaimed"; number: number; reason: string }
  | { kind: "pull-request"; number: number; reason: string }
  | { kind: "plan"; plan: ClosurePlanWithUnreadable; leftover: OwnRow; unreadable: number[]; };
