import type { GhRunner } from "./claim-b4-eligibility.types.ts";
import type { ReviewDispute } from "./index.types.ts";
import type { LogLine } from "./open-pr-file-reads.types.ts";

/** The seams a lookup of rows or pull requests runs through: the `gh` runner and the tracker's repository. */
export type RowsLookupSeams = { run?: GhRunner; repo?: string; };

/** The seams a lookup runs through, with the log its failures are reported to. */
export type LookupSeams = { run?: GhRunner; log?: LogLine; repo?: string; };

/** The options of `inBuildReason`: the clock the waiting conditions are judged against, and the tracker's repository, named in the sub-issue remedy. */
export type InBuildOptions = { nowMs?: number; repo?: string; };

/** A pull request by its number and its state, as far as the rule reads it. */
export type PullRequestRef = { number: number; state: string; };

/** The state of the pull request that closes a row: its number, and whether it is open, merged or closed. */
export type ClosingPrRead = { number: number; state: "OPEN" | "MERGED" | "CLOSED"; };

/** The pull request that declares a delivery of a row, with the paths it changes. */
export type DeliveringPrRead = { number: number; state: "OPEN" | "MERGED" | "CLOSED"; changedPaths: string[]; };

/** The declared delivery a lookup read: `pr` is undefined when nothing declared one; the lookup itself is null on a failed read. */
export type DeliveringLookup = { pr: DeliveringPrRead | undefined; };

/** The closing pull request a lookup read: `pr` is undefined when none closes the row; the lookup itself is null on a failed read. */
export type ClosingLookup = { pr: ClosingPrRead | undefined; };

/** A row's shape as the rule reads it: whether it declares paths, which ones, its sub-issues, its body and its waits. */
export type RowShape = {
    declaresPaths: boolean; declaredPaths: string[]; subIssues: number; body: string;
    labels?: RowFacts["labels"]; blockedBy?: RowFacts["blockedBy"];
};

/**
 * A pull request that declares it delivers this row without closing it, and whether it actually proposes one of the row's own Region paths.
 * `Closes:` cannot express a row whose done-when needs a step after the merge, such as a host install, so the pull request declares `Delivers:` in its body instead. A bare cross-reference is too loose, since a pull request that merely mentions a row is one too, so the declaration is what separates a delivery from a mention. The declaration is honoured only with a changed Region path, because a declaration alone is a claim by its own author.
 */
export type DeliveringPr = { state: "OPEN" | "MERGED" | "CLOSED", proposesRegionPath: boolean };

/**
 * One open pull request's review health. `reviewDecision` is GitHub's own field, which outlives the head it was posted on; `dispute` is `null` unless two different named reviewers disagree at that head.
 * `authorCommitsSinceReview` counts the non-merge commits authored by the answerer (the pull request's author, or a session's `claude` co-author) committed after the latest refusal, which tells "nobody has answered" from "answered, waiting on a re-read". Absent reads as zero.
 */
export type PrReviewHealth = { number: number, head: string, reviewDecision: string | null,
  dispute: ReviewDispute | null, authorCommitsSinceReview?: number };

export type RowFacts = { number: number, declaresPaths: boolean, subIssues: number,
  closingPr: { state: "OPEN" | "MERGED" | "CLOSED" } | undefined,
  deliveringPr?: DeliveringPr, openPrNumber?: number,
  openPrReview?: PrReviewHealth,
  body?: string, labels?: ({ name?: string } | string)[],
  blockedBy?: { nodes?: { number?: number, state?: string }[] } };

/** A held row whose pull request carries opposite verdicts at one head. */
export type Disputed = { row: RowFacts; review: NonNullable<RowFacts["openPrReview"]>; dispute: NonNullable<NonNullable<RowFacts["openPrReview"]>["dispute"]> };

/** What writing the dispute's label takes: the runner, the log and the tracker. */
export type LabelDependencies = { run: (arguments_: string[]) => string; log: (line: string) => void; repo: string };

export type DeliveryLookup = { issueNumber: number; facts: RowFacts; closing: PullRequestRef | undefined;
  declaredPaths: string[]; dependencies: RowsLookupSeams; };

/** The error a failed `gh` call threw, as far as its error stream is read. */
export type StderrCarrier = { stderr?: unknown };
