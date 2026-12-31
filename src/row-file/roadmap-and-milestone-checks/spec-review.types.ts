import type { DecisionDependencies } from "../../decisions/decision-provider.types.ts";
import type { fetchLabels as fetchIssueLabels } from "../../row-claim/claim-writes/claim-release-and-decline/row-read.ts";
import type { reviewSpec } from "../../spec-lint/spec-review.ts";
import type { defaultRun } from "../issue-body-and-region-checks/command-run.ts";
import type { ensureLabelsOn } from "./board-writes.ts";
import type { promoteRow } from "./promotion-write.ts";

/** The seams of Jev's reading of a promoted row's spec, all optional. */
export type SpecReviewDependencies = {
  /** `rows.specLint`. Absent, this checkout's declaration says. */
  enabled?: boolean;
  run?: typeof defaultRun;
  fetchLabels?: typeof fetchIssueLabels;
  ensureLabels?: typeof ensureLabelsOn;
  /** Jev as `reviewSpec` asks it. Absent, `decide("spec-review", ...)`. */
  ask?: Parameters<typeof reviewSpec>[1];
  /** The decision seam's own deps (a test's fake network). Absent, this host's provider, switches and log. */
  decision?: DecisionDependencies;
};

/** The seams of `promoteAndReviewRow`: the promote act's own, with the reading's under `review`. */
export type PromoteAndReviewDependencies = Parameters<typeof promoteRow>[1] & { review?: SpecReviewDependencies; };

/** The writes a spec review makes: the `gh` call, the label reader and the label ensurement. */
export type SpecReviewWrites = Required<Pick<SpecReviewDependencies, "run" | "fetchLabels" | "ensureLabels">>;

/** A reading's verdict as a warning names it: why the spec scored low, and the score out of 5. */
export type ScoredSpec = { reason: string; score: number; };
