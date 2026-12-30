/** An armed pull request held by a newer failed gate although an older one at its head succeeded. PURE. */
import { newestRun, normaliseConclusion, SUCCESS, workflowRunIdOf } from "../../ci/newest-check-run.ts";
import type { FailedGateInput, FailedGateVerdict, GateRunsInput, SupersedingGateVerdict, SupersessionInput, SupersessionVerdict } from "../queue-stalled.types.ts";

/**
 * An armed PR is held by a superseding gate that did not succeed, while an older run's gate at its head did. It names both runs and the one action that clears it, and never acts.
 * Only distinct workflow run ids can order two gates: without them "newest" is a completion-time guess, so such a pair is not reported.
 * A still-running newest gate is not this, since it may yet succeed, and a red gate with no success on the head is an ordinary red.
 *
 * @param given the PR's armed flag and its check runs
 * @param given.armed whether the PR is armed for auto-merge
 * @param given.runs the check runs on the PR's head, or null for none
 * @returns the verdict's code and the reason for it
 */
export function supersedingGateVerdict({ armed, runs }: GateRunsInput): SupersedingGateVerdict {
  if (!armed) return { code: "NOT_ARMED", reason: "not armed -- not this check's concern" };
  const newest = newestRun(runs, "gate");
  if (!newest) return { code: "NO_GATE", reason: "no gate run on this head" };
  const conclusion = normaliseConclusion(newest.conclusion);
  if (conclusion === null) return { code: "RUNNING", reason: "the newest gate has not concluded -- it may yet succeed" };
  if (conclusion === SUCCESS) return { code: "GREEN", reason: "the newest gate succeeded" };
  return failedGateVerdict({ runs, newest, conclusion });
}

function failedGateVerdict({ runs, newest, conclusion }: FailedGateInput): FailedGateVerdict {
  const succeeded = (runs ?? []).find((run) => run !== newest && run?.name === "gate"
    && normaliseConclusion(run.conclusion) === SUCCESS);
  if (!succeeded) {
    return { code: "RED", reason: `the newest gate concluded ${conclusion} and no gate on this head succeeded -- an `
      + "ordinary red, not a superseded one" };
  }
  return supersessionVerdict({ newest, succeeded, conclusion });
}

function supersessionVerdict({ newest, succeeded, conclusion }: SupersessionInput): SupersessionVerdict {
  const [newestId, succeededId] = [newest, succeeded].map(({ detailsUrl = "" }) => workflowRunIdOf({ detailsUrl }));
  if (newestId === null || succeededId === null || newestId <= succeededId) {
    return { code: "UNORDERED", reason: `the newest gate by time concluded ${conclusion} after a gate on this head `
      + "succeeded, but the two do not carry distinct workflow run ids, so which attempt GitHub counts cannot be read "
      + "-- not reported" };
  }
  return { code: "SUPERSEDED", reason: `blocked by a superseding ${conclusion} gate: workflow run ${newestId}'s gate `
    + `${conclusion} after run ${succeededId}'s gate succeeded at this head -- re-run workflow run ${newestId} to clear it` };
}
