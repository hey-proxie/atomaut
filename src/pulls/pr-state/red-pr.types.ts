import type { CheckRunEntry } from "../../ci/newest-check-run.types.ts";

/** A label as `gh --json labels` gives it (an object), or as the gate's fixtures give it (its name). */
export type PrLabel = string | { name?: string };

/** One check on a head, as the rollup lists it: a check run names itself `name`, a status context `context`. */
export type PrCheck = CheckRunEntry & { context?: string; status?: string };

/** A pull request as the red reading reads its labels. */
export type LabelledPr = { labels?: PrLabel[]; };

/** A pull request as the red reading reads its checks. */
export type RollupPr = { statusCheckRollup?: PrCheck[]; };

/** A pull request as the red reading reads its labels and its checks. */
export type CheckedPr = LabelledPr & RollupPr;

/** A check that failed: its name, and when it failed. */
export type RedCheck = { name: string; failedAt: number; };

/** Whether a hold stands on a pull request: the caller's test, given the pull request. */
export type HoldStands = (pr: CheckedPr) => boolean;

/** The options of the broken-checks reading: the caller's test for a hold that stands. */
export type BrokenChecksOptions = { holdStands?: HoldStands; };
