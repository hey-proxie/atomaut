// @ts-check
/** A head's checks and labels, read for whether only the refusal of its approval coverage holds it. */
import { newestPerName, normaliseConclusion } from "../../../ci/newest-check-run.ts";
import type { RollupEntry } from "../../../ci/newest-check-run.types.ts";
import { holdersOf } from "../../../holds/hold-label.ts";
import type { ReviewState } from "../../../plugins/contracts/code-host/review.types.ts";
import { brokenChecks,HOLD_OWN_JOBS } from "../../../pulls/pr-state/red-pr.ts";
import { HOLDS_NOTHING, REFUSAL_JOB } from "../held-review-checks.ts";
import type { RefusalCheck, RefusalDetails } from "./refusal-check.types.ts";

/** How much of a commit the board's words name. */
export const SHORT_HEAD = 8;

/** The `hold:` labels on the pull request of `state`, or none when the host names no labels. PURE. */
export function holdLabelsOf(state: ReviewState): string[] {
  return Array.isArray(state.view.labels) ? holdersOf(state.view.labels as string[]) : [];
}

/**
 * The failing `deliberateRefusals` check of `state`'s head when nothing else holds it, or null. It is red by the org's decider, and every other check has concluded and passed, bar the `gate` that aggregates it and the checks that are not required
 * (`state.unrequiredRed`, which hold nothing, A11-175). A check list the host could not read whole (`state.view.checksCut`) holds the head too: what it does not show may be red or running. A check still running, cancelled or errored holds the head: this is stricter than `settled`, which sets a cancelled duplicate of a passed run aside. It reads no log. PURE.
 */
export function refusalCheckOf(state: ReviewState): RefusalCheck | null {
  if (state.view.checksCut !== undefined) return null;
  const rollup = newestPerName(rollupOf(state));
  const refusal = rollup.find((check) => nameOf(check) === REFUSAL_JOB);
  if (refusal === undefined || !isRed(refusal)) return null;
  const excused = new Set([...HOLD_OWN_JOBS, ...(state.unrequiredRed ?? [])]);
  if (rollup.some((check) => !excused.has(nameOf(check)) && !HOLDS_NOTHING.includes(normaliseConclusion(String(check.conclusion ?? "")) ?? ""))) return null;
  const { detailsUrl } = refusal as RefusalDetails;
  return { detailsUrl: typeof detailsUrl === "string" ? detailsUrl : null };
}

/** The checks of the pull request in `state` as the host read it (`state.view.statusCheckRollup`), or none when it names none. PURE. */
export function rollupOf(state: ReviewState): RollupEntry[] {
  return Array.isArray(state.view.statusCheckRollup) ? state.view.statusCheckRollup : [];
}

/** The name `check` goes by in the rollup. PURE. */
function nameOf(check: RollupEntry): string {
  return String(check?.name ?? "");
}

/** Whether `check` is red, as the org's one decider reads it (`red-pr.ts`), with no hold excusing any job. PURE. */
function isRed(check: RollupEntry): boolean {
  return brokenChecks({ statusCheckRollup: [check] }, { holdStands: () => false }).length > 0;
}
