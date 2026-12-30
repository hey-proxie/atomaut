// @ts-check
import { CLAIM_LABEL } from "../../claims/claim-labels.ts";
import type { RefFact } from "../../holds/wait-condition.types.ts";
import { SESSION_PREFIX } from "../../project/project-vocabulary.ts";
import type { HoldTarget, OpenPullRequestsGiven } from "./pr-hold-state.types.ts";
export { armabilityOf, armVerdict, disarmVerdict, REARM_LABEL } from "../../auto-arm/arm-verdicts.ts";
export { HOLD_PREFIX, holdersOf } from "../../holds/hold-label.ts";
export type { HoldTarget, PullRequestRef } from "./pr-hold-state.types.ts";

/** A held test file imports these two types from this module; they stay here until that file is rewritten. */

/**
 * IS THE ROW THIS HOLD WAITS FOR ONE NOBODY IS WORKING? A REASON when it is, `null` when it is not or when the question does not apply.
 *
 * **A hold that waits for a row nobody is working never ends.**
 *
 * The question applies only to a `closed` wait on an OPEN row. A `merged`, `labelled` or `unlabelled` condition, `manual`, or a target already closed is not
 * "waiting for a claimant", and a refusal there would be a rule about something else. CLAIMED is the claim vocabulary's own: `in-progress`, or any `session:` label
 * (a claim recorded before its owner is named has the first and not the second, and is still a claim). `openPullRequests` are the pull requests that close the
 * target: a row with one is in flight whoever claimed it.
 * @param target the row the hold waits for, with its wait, its state and its labels
 * @param given what the caller read; this calls nothing
 * @param given.openPullRequests the pull requests that close the target: a row with one is in flight whoever claimed it
 */
export function holdTargetIdleReason(target: HoldTarget, { openPullRequests }: OpenPullRequestsGiven): string | null {
  const { wait, fact } = target;
  if (wait.state !== "closed" || fact.state !== "open") return null;
  const isInFlight = isClaimedRow(fact.labels) || openPullRequests.length > 0;
  if (isInFlight) return null;
  return `${wait.key} is OPEN, nobody holds it (no \`${CLAIM_LABEL}\` and no \`${SESSION_PREFIX}*\` label) and no open pull request closes it, so the condition cannot come true `
    + "while it stays so: the held pull request would sit green until somebody happens to claim the row";
}

/**
 * Whether a row's labels say somebody is working it: a claim, or a session that owns it.
 * @param labels the row's labels
 */
function isClaimedRow(labels: RefFact["labels"]): boolean {
  return labels.some((label) => label === CLAIM_LABEL || label.startsWith(SESSION_PREFIX));
}
