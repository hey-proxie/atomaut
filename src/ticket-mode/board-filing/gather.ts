// @ts-check
/**
 * What a filing pass finds unsettled (HEY-265): the detector items that are due, the findings and writer requests of the runs on the queue, those of runs that left it, as long as the last pass held them, and the shared reasons of finished tickets (HEY-656). What the daily cap does not
 * govern is settled on the way (`gather/aside.ts`) and not answered.
 */
import { dueDetectors } from "./gather/due-detectors.ts";
import { sendElsewhere } from "./gather/elsewhere.ts";
import { pendingFindings } from "./gather/findings.ts";
import type { Bound } from "./gather/moved.types.ts";
import { pendingRequests } from "./gather/requests.ts";
import { filesOf, runsOf } from "./gather/runs.ts";
import { pendingSharedReasons } from "./gather/same-reason.ts";
import type { PassState } from "./pass-state.ts";
import type { Pending, PendingFinding } from "./pending.types.ts";

/**
 * Everything unsettled that the daily cap governs. What it does not govern is settled on the way.
 * @param state the pass
 */
export async function gatherPending(state: PassState): Promise<Pending[]> {
  const pending: Pending[] = await dueDetectors(state);
  const bound: Bound<PendingFinding>[] = [];
  const runsRead = await filesOf(runsOf(state));
  for (const { run, found, requested } of runsRead) pending.push(...(await pendingFindings(state, { run, found }, bound)), ...(await pendingRequests(state, { run, requested })));
  await sendElsewhere(state, bound);
  pending.push(...(await pendingSharedReasons(state)));
  return pending;
}
