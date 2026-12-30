/** The recorded `gate` check runs of #1605 and #1617, and the pairs made from them that carry no order. */
import type { GateRunLink } from "../../packaging/merge-queue/queue-stalled.types.ts";

/**
 * #1617's two `gate` entries at head `84f684dd`, as `statusCheckRollup` returned them (GraphQL, read 2026-09-14 by
 * worker-tooling), in GitHub's order and with the fields `gh pr list --json statusCheckRollup` carries. The CANCELLED
 * run is the NEWER workflow run (34858134371) and "completed" at 14:49:32Z, before it started and before the older
 * run's gate (34858130620) succeeded at 14:51:42Z.
 */
export const PR_1617_GATES = [
  { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "CANCELLED", startedAt: "2026-09-14T14:49:33Z",
    completedAt: "2026-09-14T14:49:32Z", workflowName: "ci",
    detailsUrl: "https://github.com/a11ign/a11ign/actions/runs/34858134371/job/104022946741" },
  { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-09-14T14:51:37Z",
    completedAt: "2026-09-14T14:51:42Z", workflowName: "ci",
    detailsUrl: "https://github.com/a11ign/a11ign/actions/runs/34858130620/job/104023707501" },
];

/**
 * #1605's pair at its merged head `8c1ebc44` (REST check-runs, read 2026-09-14), in the rollup's field shape: the
 * cancelled gate in the OLDER run 34855015256, the success in the LATER run 34855153052. Not blocked; merged.
 */
export const PR_1605_GATES = [
  { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "CANCELLED", startedAt: "2026-09-14T14:22:34Z",
    completedAt: "2026-09-14T14:22:33Z", workflowName: "ci",
    detailsUrl: "https://github.com/a11ign/a11ign/actions/runs/34855015256/job/104012833979" },
  { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-09-14T14:26:18Z",
    completedAt: "2026-09-14T14:26:21Z", workflowName: "ci",
    detailsUrl: "https://github.com/a11ign/a11ign/actions/runs/34855153052/job/104014192412" },
];

/**
 * The same entries with no run id -- what completion-time ordering alone sees.
 * @param runs the gate runs, each with the link to its run
 */
export const withoutRunIds = (runs: GateRunLink[]) => runs.map(({ detailsUrl, ...rest }) => {
  void detailsUrl;
  return rest;
});

/**
 * #1631's review: pairs that do NOT carry two distinct workflow run ids. In each, the CANCELLED gate is the newer one BY TIME
 * (it completes at 14:52:00Z, after the success at 14:51:42Z), which is the only order `newestRun` can fall back to.
 */
export const LATER_CANCELLED = { ...PR_1617_GATES[0], completedAt: "2026-09-14T14:52:00Z" };

export const UNORDERED_PAIRS: Record<string, object[]> = {
  "both id-free": withoutRunIds([LATER_CANCELLED, PR_1617_GATES[1]]),
  "the newest without a run id, the success with one": [...withoutRunIds([LATER_CANCELLED]), PR_1617_GATES[1]],
  "the newest with a run id, the success without one": [LATER_CANCELLED, ...withoutRunIds([PR_1617_GATES[1]])],
  "one workflow run holding both (a re-run job)": [{ ...LATER_CANCELLED, detailsUrl: PR_1617_GATES[1].detailsUrl }, PR_1617_GATES[1]],
};
