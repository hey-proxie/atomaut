// @ts-check
/**
 * A merge or a close read from the code host, or a closed pull request found open again, recorded in the run that holds the pull request; and the pass's first step, which asks about each pull request the tracker still reads as open.
 */

import { pullLabel } from "../../board-view/pull-label.ts";
import { pullsOf } from "../../board-view/view-types-and-filters.ts";
import { log,update } from "../../pool/pool-state.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { replace } from "../../queue/queue-entries-and-outcomes.ts";
import { hasLogEvent, logEvent, mergedFields } from "../../queue/run-log.ts";
import type { Pass, Pull } from "../sweep.types.ts";
import { isAskDue, OPEN_READ_MS, readEnded } from "./host-reads.ts";
import type { Ended } from "./recorded-ends.types.ts";

/**
 * Record what the host reads of a pull request a run holds, where it differs from the state `recorded`: that it ended, or that a closed one is open again.
 * @param pass what the pass works on
 * @param standing the pull request, what the host read of it, and the time
 * @param recorded the state the run holds
 */
export function recordStanding(pass: Pass, standing: Ended, recorded: string | undefined): void {
  if (standing.read.state === "open") {
    if (recorded === "closed") recordReopened(pass, standing.pull);
  } else if (recorded !== standing.read.state) recordEnded(pass, standing);
}

/**
 * Record that a pull request recorded closed is open again.
 * @param pass what the pass works on
 * @param pull the pull request
 */
function recordReopened(pass: Pass, pull: Pull): void {
  pass.memory.closedTimes.delete(pull.url);
  update(pass.ctx, (queue) => replace(queue, pull.key, (entry) => ({ ...entry, pullStates: { ...entry.pullStates, [pull.url]: "open" } })));
  log(`${pull.key}: ${pullLabel(pull.url)} open again (read from the code host)`);
}

/**
 * The pull requests of `entry` whose record says neither merged nor closed.
 * @param entry the run
 */
const openPullsOf = (entry: Entry): string[] => pullsOf(entry).map(({ url }) => url).filter((url) => entry.pullStates?.[url] !== "merged" && entry.pullStates?.[url] !== "closed");

/**
 * Ask the code host about each pull request of `entry` the tracker still reads as open, when its run has been finished for {@link OPEN_READ_MS}, and record the merge or the close it reads. A state the tracker already reads as ended stands.
 * @param pass what the pass works on
 * @param entry the finished run
 */
export async function adoptOpenReads(pass: Pass, entry: Entry): Promise<void> {
  if (pass.ctx.now() - (entry.finishedAt ?? pass.ctx.now()) < OPEN_READ_MS) return;
  for (const url of openPullsOf(entry)) await adoptOne(pass, { key: entry.ticket.key, url });
}

/**
 * Ask the code host about one open pull request, if it is due and the pass has a read left, and record what it reads.
 * @param pass what the pass works on
 * @param pull the pull request
 */
async function adoptOne(pass: Pass, pull: Pull): Promise<void> {
  if (!isAskDue(pass, pull.url)) return;
  const read = await readEnded(pass.ctx, pull.url);
  if (read !== null && read.state !== "open") recordEnded(pass, { pull, read, at: pass.ctx.now() });
}

/**
 * Record that a pull request ended as the host reads it: its state in the run's `pullStates` and, for a merge, one `merged` event with its commit and time. The queue is read again, since the host was asked in between. A close's time is kept for
 * the run's outcome file.
 * @param pass what the pass works on
 * @param ended the pull request, what the host read of it, and the time
 */
function recordEnded(pass: Pass, ended: Ended): void {
  if (ended.read.state === "closed") pass.memory.closedTimes.set(ended.pull.url, ended.read.closedAt);
  update(pass.ctx, (queue) => withEnded(queue, ended));
  log(`${ended.pull.key}: ${pullLabel(ended.pull.url)} ${ended.read.state} (read from the code host, the tracker still read it open)`);
}

/**
 * `queue` with the pull request's state recorded in its run, and, for a merge the log has not seen, a `merged` event. PURE.
 * @param queue the queue of runs
 * @param ended the pull request, what the host read of it, and the time
 */
function withEnded(queue: Queue, ended: Ended): Queue {
  const { pull, read } = ended;
  const state = read.state === "merged" ? "merged" : "closed";
  const recorded = replace(queue, pull.key, (entry) => ({ ...entry, pullStates: { ...entry.pullStates, [pull.url]: state } }));
  if (state === "closed" || hasLogEvent(recorded, pull.key, (event) => event.kind === "merged" && event.url === pull.url)) return recorded;
  return logEvent(recorded, pull.key, { at: ended.at, body: { kind: "merged", url: pull.url, ...mergedFields({ commit: read.mergeCommit, mergedAt: read.mergedAt }) } });
}
