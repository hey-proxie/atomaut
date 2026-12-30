// @ts-check
/** The rounds on open pull requests that wait for CPU (HEY-526), which the desk calls cores back for. The cores each needs are admission's own figure, so the desk and the pool cannot disagree. PURE. */
import { isOpenPullRound } from "../../board-view/pull-reviews/open-pull-rounds.ts";
import type { ViewEntry } from "../../board-view/view-types-and-filters.ts";
import { needOf } from "../../host-pressure/admission.ts";
import type { Peaks } from "../../host-pressure/resource-use/peaks.types.ts";
import { roleOf, ticketRunKeys } from "../../host-pressure/run-keys.ts";
import type { KeySource } from "../../host-pressure/run-keys.types.ts";
import type { Sample } from "../../host-pressure/sample.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { WaitingStart } from "./waiting-starts.types.ts";

/** Whether `entry` is a round on an open pull request that the host's cores keep from starting. PURE. */
const isWaitingForCpu = (entry: Entry): boolean => isOpenPullRound(entry as ViewEntry) && entry.fitWait?.on === "load" && entry.fitWait.givesWay !== true;

/** The rounds of the queue of `source` that wait for CPU on the host of `sample`, a batch once, each with what `peaks` say it needs. PURE. */
export function waitingStarts(source: KeySource, peaks: Peaks, sample: Sample): WaitingStart[] {
  if ("unavailable" in sample) return [];
  const { queue, clones } = source;
  const runs = new Map(queue.entries.filter(isWaitingForCpu).map((entry) => [entry.batch ?? entry.ticket.key, entry]));
  return runs.values().map((entry) => {
    const role = roleOf(entry, source);
    return { key: entry.ticket.key, jobs: needOf({ role, keys: ticketRunKeys(role, entry, clones) }, peaks, sample).tokens };
  }).toArray();
}
