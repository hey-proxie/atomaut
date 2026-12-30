import type { GhRunner } from "../../overlap/claim-b4-eligibility.types.ts";
import type { LogLine } from "../../overlap/open-pr-file-reads.types.ts";
import type { RowFacts } from "./in-build.types.ts";
import type { RowsLookupSeams } from "./row-pulls.types.ts";

/** The seams a lookup runs through, with the log its failures are reported to. */
export type LookupSeams = { run?: GhRunner; log?: LogLine; repo?: string; };

/** A pull request by its number and its state, as far as the rule reads it. */
export type PullRequestRef = { number: number; state: string; };

/** A row's shape as the rule reads it: whether it declares paths, which ones, its sub-issues, its body and its waits. */
export type RowShape = {
    declaresPaths: boolean; declaredPaths: string[]; subIssues: number; body: string;
    labels?: RowFacts["labels"]; blockedBy?: RowFacts["blockedBy"];
};

export type DeliveryLookup = { issueNumber: number; facts: RowFacts; closing: PullRequestRef | undefined;
  declaredPaths: string[]; dependencies: RowsLookupSeams; };
