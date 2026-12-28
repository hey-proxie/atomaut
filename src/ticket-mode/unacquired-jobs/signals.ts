/**
 * module: the items of the runs out of tries (HEY-394). A pull request's run holds work up, so it needs a person. A scheduled run waits for its workflow's next one (HEY-556): one miss is watched, and two in a row need a person. PURE.
 */
import type { BoardSignal } from "../board-signals/store.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { missesByWorkflow } from "./misses.ts";
import { recordKey } from "./store.ts";
import type { UnacquiredRecord } from "./store.types.ts";
import { waitSentence } from "./words.ts";

/** How every item of this source names its target. */
export const TARGET = "unacquired:";

/** What acts on one miss. */
export const WAIT_ACT = "nothing to do: the board waits for the next scheduled run";

/** The items of `records`; `isFollowed` says whether a pull request is followed, and then its own item says it. */
export function unacquiredSignals(records: readonly UnacquiredRecord[], isFollowed: (pull: string) => boolean): BoardSignal[] {
  const ofPulls = records.flatMap((record) => (record.pull === null || isFollowed(record.pull) ? [] : pullSignals(record.pull, record)));
  return [...ofPulls, ...missesByWorkflow(records).map(missSignal)];
}

/** The item of the run of `pull`, as a list of one, or none while it is not out of tries. */
function pullSignals(pull: string, record: UnacquiredRecord): BoardSignal[] {
  const { view, repository, runId } = record;
  if (view?.state !== "spent") return [];
  const reason = `${pullLabel(pull)}: ${waitSentence(record)}`;
  return [{ kind: "needs-you", key: null, reason, since: view.at, act: `rerun_checks(pull: "${pull}")`, target: `${TARGET}${recordKey(repository, runId)}` }];
}

const addressOf = ({ repository, runId }: UnacquiredRecord): string => `https://github.com/${repository}/actions/runs/${runId}`;

/** The one item of a workflow's `misses`, oldest first: it names the two newest. */
function missSignal(misses: readonly UnacquiredRecord[]): BoardSignal {
  const newest = misses.at(-1)!;
  const { repository, workflow, view } = newest;
  const shared = { key: null, since: view!.at, target: `${TARGET}${repository}:${workflow}` };
  if (misses.length === 1) {
    const reason = `${repository} ${workflow}: ${waitSentence(newest)}; its next scheduled run that gets its machine settles this (${addressOf(newest)})`;
    return { ...shared, kind: "scheduled-run-no-machine", reason, act: WAIT_ACT };
  }
  const both = misses.slice(-2).map((miss) => `${addressOf(miss)}: ${waitSentence(miss)}`).join("; ");
  const reason = `${repository} ${workflow}: two scheduled runs in a row got no machine from GitHub: ${both}`;
  const act = `"Re-run failed jobs" on ${addressOf(newest)}, or give the job another runner; a scheduled run that gets its machine clears this`;
  return { ...shared, kind: "needs-you", reason, act };
}
