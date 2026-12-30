/**
 * The fixtures `queue-held-remainder.test.ts` shares with the test files of the modules split out of its subject.
 */
import { fakePullUrl } from "../../../plugins/fakes/code-host.ts";
import type { Entry } from "../queue-entries-and-outcomes.ts";

export const REPO = "a11ign";
export const STEP_ONE_PR = fakePullUrl(`a11ign/${REPO}`, 5776);
export const OTHER_PR = fakePullUrl(`a11ign/${REPO}`, 5700);
export const PARTIAL = "step 1 of 2. What remains is step 2: the SECURITY.md change, held back while A11-547 held that file";
/** The step-2 run the board held back while A11-547 held `SECURITY.md`: queued, stacked on nothing, stashed by the round that answered step 1's pull request. */
export const stashedStepTwo = (): Entry => ({
  ticket: { key: "A11-589", branch: "a11-589-security" }, repos: [REPO], model: "opus", effort: "high", planned: true, plannedRepo: REPO, projectRepo: REPO, paths: [`${REPO}:SECURITY.md`], phase: "queued", queuedAt: 50,
  steps: [{ step: 1, of: 2, prs: [STEP_ONE_PR], open: true }],
}) as unknown as Entry;
/** A11-589 as the a11ign board held it: step 1's round ended `reviewed`, with its record of step 1 still open, and the held-back step 2 in `afterRound`. `over` is set over it. */
export const heldRemainder = (over: Record<string, unknown> = {}): Entry => ({
  ticket: { key: "A11-589", branch: "a11-589-security" }, repos: [REPO], model: "opus", effort: "high", planned: true, plannedRepo: REPO, projectRepo: REPO, paths: [`${REPO}:SECURITY.md`], phase: "finished", finishedAt: 100,
  outcome: { kind: "reviewed", prs: [{ repo: REPO, url: STEP_ONE_PR }] }, partial: PARTIAL, declared: { kind: "partial", remains: PARTIAL, urls: [STEP_ONE_PR] }, pullStates: { [STEP_ONE_PR]: "merged" },
  steps: [{ step: 1, of: 2, prs: [STEP_ONE_PR], open: true }], afterRound: stashedStepTwo(), ...over,
}) as unknown as Entry;
