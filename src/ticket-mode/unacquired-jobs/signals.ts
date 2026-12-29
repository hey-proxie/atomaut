/**
 * module: the items of the runs out of tries (HEY-394). A pull request's run holds work up, so it needs a person. A scheduled run waits for its workflow's next one (HEY-556): one miss is watched, and two in a row need a person. PURE.
 */
import { present } from "../../lib/present.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { MISSES_KEPT, missesByWorkflow } from "./misses.ts";
import type { IsFollowed } from "./signals.types.ts";
import { recordKey } from "./store.ts";
import type { UnacquiredRecord } from "./store.types.ts";
import { waitSentence } from "./words.ts";

/** How every item of this source names its target. */
export const TARGET = "unacquired:";

/** What acts on one miss. */
const WAIT_ACT = "nothing to do: the board waits for the next scheduled run";

/** The items of `records`; `isFollowed` says whether a pull request is followed, and then its own item says it. */
export function unacquiredSignals(records: readonly UnacquiredRecord[], isFollowed: IsFollowed): BoardSignal[] {
  const ofPulls = records.flatMap((record) => (record.pull === null || isFollowed(record.pull) ? [] : pullSignals(record.pull, record)));
  return [...ofPulls, ...missesByWorkflow(records).map(missSignal)];
}

/** The item of the run of `pull`, by its `record`, as a list of one, or none while it is not out of tries. */
function pullSignals(pull: string, record: UnacquiredRecord): BoardSignal[] {
  const { view, repository, runId } = record;
  if (view?.state !== "spent") return [];
  const reason = `${pullLabel(pull)}: ${waitSentence(record)}`;
  return [{ kind: "needs-you", key: null, reason, since: view.at, act: `rerun_checks(pull: "${pull}")`, target: `${TARGET}${recordKey(repository, runId)}` }];
}

const addressOf = ({ repository, runId }: UnacquiredRecord): string => `https://github.com/${repository}/actions/runs/${runId}`;

/** The one item of a workflow's `misses`, oldest first. */
const missSignal = (misses: readonly UnacquiredRecord[]): BoardSignal => (misses.length === 1 ? watchedSignal(misses[0]) : inRowSignal(misses.slice(-MISSES_KEPT)));

/** The fields every item of the misses of a workflow has, by the `repository`, `workflow` and `view` of its newest miss. */
const itemOf = ({ repository, workflow, view }: UnacquiredRecord): Pick<BoardSignal, "key" | "since" | "target"> =>
  ({ key: null, since: present(view, "the view of a miss").at, target: `${TARGET}${repository}:${workflow}` });

/** The item of one `miss`: nobody has to act. */
function watchedSignal(miss: UnacquiredRecord): BoardSignal {
  const reason = `${miss.repository} ${miss.workflow}: ${waitSentence(miss)}; its next scheduled run that gets its machine settles this (${addressOf(miss)})`;
  return { ...itemOf(miss), kind: "scheduled-run-no-machine", reason, act: WAIT_ACT };
}

/** The item of two misses in a row, `both`, oldest first: it is a person's. */
function inRowSignal(both: readonly UnacquiredRecord[]): BoardSignal {
  const newest = present(both.at(-1), "the newest of the misses");
  const said = both.map((miss) => `${addressOf(miss)}: ${waitSentence(miss)}`).join("; ");
  const reason = `${newest.repository} ${newest.workflow}: two scheduled runs in a row got no machine from GitHub: ${said}`;
  const act = `"Re-run failed jobs" on ${addressOf(newest)}, or give the job another runner; a scheduled run that gets its machine clears this`;
  return { ...itemOf(newest), kind: "needs-you", reason, act };
}
