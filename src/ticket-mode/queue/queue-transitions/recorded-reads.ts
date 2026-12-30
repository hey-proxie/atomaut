/**
 * The readings the board records on each run: the state of a finished run's pull requests and of its ticket, the paths and blockers a queued run's plan
 * declares, the heads of its blockers, and the files and verdicts of its pull requests. Each one is kept as the watch or the tracker read it.
 */
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import type { Blocker, PullState } from "../../../plugins/contracts/tracker-records.types.ts";
import { settledByPulls } from "../../board-view/pull-requests/pull-settled.ts";
import { earlierPullsOf } from "../../board-view/steps/plan-steps.ts";
import { pullsOf, type StackBaseRecord } from "../../board-view/view-types-and-filters.ts";
import { type Entry, type Queue, replace, SETTLED } from "../queue-entries-and-outcomes.ts";
import { hasLogEvent, logEvent } from "../run-log.ts";
import { onStepBranches } from "../steps/queue-step-branches.ts";
import { withProjectRepository } from "../ticket-reads/project-repository-read.ts";
import { noteListedStops } from "../waits/queue-blocker-wait.ts";
import { isPathsUnread } from "../waits/start-reads.ts";
import type { VerdictNotPostedGiven } from "./recorded-reads.types.ts";

/**
 * The keys of finished runs that neither the tracker nor their pull requests have settled yet: the ones worth asking about again. A run declared partial whose pull
 * requests merged is not settled by them: its ticket stays open and the board may queue its next step, so the tracker is asked again, and a ticket finished
 * since the pull request was open is seen before a step is queued for it.
 * @param queue the board's queue
 */
export function unsettledKeys(queue: Queue): string[] {
  return queue.entries.filter((entry) => entry.phase === "finished" && (isUnsettled(entry) || isCompletedBeforeMerge(entry))).map((entry) => entry.ticket.key);
}

/**
 * A finished run neither the tracker nor its pull requests have settled, or a partial one whose ticket the tracker has not finished and whose pull requests merged, or whose state is not known (HEY-206: `set_state` forgets it). PURE.
 * @param entry the finished run to check
 */
const isUnsettled = (entry: Entry): boolean => !SETTLED.has(entry.trackerState ?? "")
  && (settledByPulls(entry) === null || (entry.partial !== undefined && (settledByPulls(entry) === "completed" || entry.trackerState === undefined)));

/**
 * A partial run whose ticket the tracker read Completed before it read its pull requests merged: the tracker's integration completes a ticket as the merge lands, and a read between the two sees the
 * ticket done and the pull request open. The run's pull requests are asked again until they say, so the completion is found to be early and put back. A ticket a person completed is no longer asked about once
 * the board has found that out. PURE.
 * @param entry the finished run to check
 */
const isCompletedBeforeMerge = (entry: Entry): boolean => entry.partial !== undefined && entry.trackerState === "completed" && entry.completedBy === undefined && settledByPulls(entry) === null;

/**
 * Record the state of each finished run's pull requests, for each run the tracker named. A pull request the run holds that has ended keeps its state when the tracker leaves it out ({@link endedAndUnread}), and a recorded merge stays recorded when
 * the tracker still reads the pull request open ({@link stillMerged}).
 * @param queue the board's queue
 * @param pulls the pull request states the tracker read, by ticket and then by URL
 * @param now the time of the reading
 */
export function recordPullStates(queue: Queue, pulls: ReadonlyMap<string, Readonly<Record<string, PullState>>>, now?: number): Queue {
  const recorded = { ...queue, entries: queue.entries.map((entry) => {
    const states = pulls.get(entry.ticket.key);
    return states !== undefined && entry.phase === "finished" ? { ...entry, pullStates: { ...endedAndUnread(entry, states), ...states, ...stillMerged(entry, states) } } : entry;
  }) };
  let next: Queue = recorded;
  for (const entry of queue.entries) {
    const urls = turnedMerged(next, entry, pulls.get(entry.ticket.key) ?? {});
    for (const url of urls) next = logEvent(next, entry.ticket.key, { at: now, body: { kind: "merged", url } });
  }
  return next;
}

/**
 * The pull requests of the finished `entry` that `states` turns merged, each to be logged once: it was not merged in the record before, and the log of `queue` has not seen it merge. One an earlier run of the ticket merged is not new, though a long
 * loop's log no longer holds its event. PURE.
 * @param queue the board's queue
 * @param entry the finished run
 * @param states the pull request states read, by URL
 */
function turnedMerged(queue: Queue, entry: Entry, states: Readonly<Record<string, PullState>>): string[] {
  if (entry.phase !== "finished") return [];
  const earlier = earlierPullsOf(entry);
  return Object.keys(states).filter((url) => states[url] === "merged" && entry.pullStates?.[url] !== "merged" && !earlier.has(url)
    && !hasLogEvent(queue, entry.ticket.key, (event) => event.kind === "merged" && event.url === url));
}

/**
 * The pull requests `entry` recorded as merged that the tracker's `read` still calls open: Linear's link lags a merge the board has read from the code host, and a merge is never taken back. A closed one can be reopened, so it follows the
 * tracker. PURE.
 * @param entry the run whose recorded merges are kept
 * @param read the pull request states the tracker read, by URL
 */
function stillMerged(entry: Entry, read: Readonly<Record<string, PullState>>): Readonly<Record<string, PullState>> {
  return Object.fromEntries(Object.entries(read).filter(([url, state]) => state === "open" && entry.pullStates?.[url] === "merged").map(([url]): [string, PullState] => [url, "merged"]));
}

/**
 * The states `entry` recorded for pull requests it holds that the tracker's `read` leaves out and that have ended: a pull request the tracker never links (one the board found by name, from a repository that was transferred) is
 * settled by what the board read of it, and the tracker's next answer must not unsettle it. An `open` state is not kept: it is read again. PURE.
 * @param entry the run whose ended pull requests are kept
 * @param read the pull request states the tracker read, by URL
 */
function endedAndUnread(entry: Entry, read: Readonly<Record<string, PullState>>): Readonly<Record<string, PullState>> {
  const held = new Set(pullsOf(entry).map(({ url }) => url));
  const unread = Object.entries(entry.pullStates ?? {}).filter(([url, state]) => (state === "merged" || state === "closed") && held.has(url) && read[url] === undefined);
  return Object.fromEntries(unread);
}

/**
 * Record the paths each queued run's plan declares, for each run whose plan was read, and clear why it could not be (`pathsFailure`). A run that has
 * started keeps what it started with. `stepPaths` is the paths each step section of the plan lists, by step number, for a plan that has any; a plan read again that has none drops what was recorded.
 * @param queue the board's queue
 * @param paths the paths each run's plan declares, by ticket
 * @param stepPaths the paths each step section of the plan lists, by ticket and then by step number
 */
export function recordPaths(queue: Queue, paths: ReadonlyMap<string, readonly string[]>, stepPaths: ReadonlyMap<string, Readonly<Record<string, readonly string[]>>> = new Map()): Queue {
  return { ...queue, entries: queue.entries.map((entry) => {
    const found = paths.get(entry.ticket.key);
    if (found === undefined || entry.phase !== "queued") return entry;
    const rest = withoutKeys(entry, "pathsFailure", "pathsRetryAt", "stepPaths");
    const ofSteps = stepPaths.get(entry.ticket.key);
    return { ...rest, paths: found, ...(!(ofSteps === undefined || Object.keys(ofSteps).length === 0) && { stepPaths: ofSteps }) };
  }) };
}

/**
 * Record why each queued run's plan could not be downloaded, and when the board asks again (`retryAt`), so the board says why it waits. A run whose plan is read keeps its paths, and
 * is not held by this; the run is asked again once `retryAt` has passed, as its paths are still unread.
 * @param queue the board's queue
 * @param failures why each run's plan could not be downloaded, by ticket
 * @param retryAt the time the board asks again
 */
export function recordPathsFailure(queue: Queue, failures: ReadonlyMap<string, string>, retryAt?: number): Queue {
  return { ...queue, entries: queue.entries.map((entry) => {
    const reason = failures.get(entry.ticket.key);
    return reason !== undefined && entry.phase === "queued" ? { ...entry, pathsFailure: reason, ...(retryAt !== undefined && { pathsRetryAt: retryAt }) } : entry;
  }) };
}

/**
 * The queued runs whose plan paths have not been read yet.
 * @param queue the board's queue
 */
export const unreadPaths = (queue: Queue): Entry[] => queue.entries.filter(isPathsUnread);

/**
 * Record the files a finished run's open pull requests change, by URL, as the watch read them.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param files the files each pull request changes, by URL
 */
export function recordPullFiles(queue: Queue, key: string, files: Readonly<Record<string, readonly string[]>>): Queue {
  return replace(queue, key, (entry) => (entry.phase === "finished" ? { ...entry, pullFiles: files } : entry));
}

/**
 * Record why a finished run's reviewer verdict is not on its pull request, or clear it with `undefined` once one is. `retryAt` is when the pool next starts a fresh reviewer for it, absent when none is scheduled;
 * it is cleared with the reason.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param given why the verdict is not on the pull request, and when the pool next starts a fresh reviewer for the run
 * @param given.reason why the verdict is not on the pull request, or undefined once it is
 * @param given.retryAt the time the pool next starts a fresh reviewer for the run
 */
export function recordVerdictNotPosted(queue: Queue, key: string, given: VerdictNotPostedGiven): Queue {
  const { reason, retryAt } = given;
  return replace(queue, key, (entry) => {
    if (entry.phase !== "finished") return entry;
    const rest = withoutKeys(entry, "verdictNotPosted", "verdictRetryAt");
    if (reason === undefined) return rest;
    return { ...rest, verdictNotPosted: reason, ...(retryAt !== undefined && { verdictRetryAt: retryAt }) };
  });
}

/**
 * Record what a finished run's stacked pull requests need said of their bases, or clear it with `undefined` once none does.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param notes what is said of each base, by URL, or undefined once none is
 */
export function recordRetargets(queue: Queue, key: string, notes: Readonly<Record<string, string>> | undefined): Queue {
  return replace(queue, key, (entry) => {
    if (entry.phase !== "finished") return entry;
    const rest = withoutKeys(entry, "retargets");
    return notes === undefined ? rest : { ...rest, retargets: notes };
  });
}

/**
 * Record the tickets that block each queued run, for each run the tracker was asked about, and when they were read (`readAt`): the age of what a start is decided on. A read clears the failure
 * an earlier one left. A run that has started keeps what it started with.
 * @param queue the board's queue
 * @param blockers the tickets that block each run, by ticket
 * @param readAt the time the blockers were read
 */
export function recordBlockers(queue: Queue, blockers: ReadonlyMap<string, readonly Blocker[]>, readAt?: number): Queue {
  return { ...queue, entries: queue.entries.map((entry) => {
    const found = blockers.get(entry.ticket.key);
    if (found === undefined || entry.phase !== "queued") return entry;
    const rest = withoutKeys(entry, "blockersFailure", "blockersReadAt");
    const stoppedForBlocker = entry.stoppedForBlocker === undefined ? {} : { stoppedForBlocker: noteListedStops(entry.stoppedForBlocker, { found: found.map(({ key }) => key), at: readAt ?? entry.stoppedForBlocker.at }) };
    return { ...rest, ...stoppedForBlocker, blockers: onStepBranches(found.map((blocker) => withKnownHead(blocker, entry.blockers)), queue.entries), ...(readAt !== undefined && { blockersReadAt: readAt }) };
  }) };
}

/**
 * Record the repository each queued run's project names (`project-repository.ts`), by key. A key the map leaves out keeps what it had, so a source that
 * could not say does not clear a repository it named before.
 * @param queue the board's queue
 * @param repos the repository each run's project names, by ticket, or null when it names none
 */
export function recordProjectRepos(queue: Queue, repos: ReadonlyMap<string, string | null>): Queue {
  return { ...queue, entries: queue.entries.map((entry) => {
    const found = repos.get(entry.ticket.key);
    return found !== undefined && entry.phase === "queued" ? withProjectRepository(entry, found) : entry;
  }) };
}

/**
 * Record what a run was branched from (or clear it, for `undefined`), by key: the pool keeps it current as the blocker's branch moves.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param stackBase what the run was branched from, or undefined to clear it
 */
export function recordStackBase(queue: Queue, key: string, stackBase: StackBaseRecord | undefined): Queue {
  return replace(queue, key, (entry) => ({ ...entry, stackBase }));
}

/**
 * Record the commit each stacked blocker's branch is at, by run and then by blocker key, on the blockers of the queued runs as they are now: a
 * read that is slow to answer never writes back the blockers it read before the tracker answered again. A blocker with no head read has none.
 * @param queue the board's queue
 * @param heads the commit each blocker's branch is at, by ticket and then by blocker key
 */
export function recordHeads(queue: Queue, heads: ReadonlyMap<string, ReadonlyMap<string, string>>): Queue {
  return { ...queue, entries: queue.entries.map((entry) => {
    const found = heads.get(entry.ticket.key);
    if (found === undefined || entry.phase !== "queued" || entry.blockers === undefined) return entry;
    return { ...entry, blockers: entry.blockers.map((blocker) => withHead(blocker, found.get(blocker.key))) };
  }) };
}

/**
 * The blocker read now, with the head last read for the same ticket on the same branch: a read of blockers does not drop what a start decides a stack on until the heads are read again. PURE.
 * @param blocker the blocker as it was read now
 * @param earlier the blockers read before, which hold the head last read
 */
const withKnownHead = (blocker: Blocker, earlier: readonly Blocker[] | undefined): Blocker => {
  const known = earlier?.find((each) => each.key === blocker.key && each.branch === blocker.branch)?.head;
  return known === undefined || blocker.head !== undefined ? blocker : { ...blocker, head: known };
};

/**
 * A blocker with the head given, or with none when `head` is undefined. PURE.
 * @param blocker the blocker whose head is set, or cleared when none is given
 * @param head the commit the blocker's branch is at, when it is known
 */
const withHead = (blocker: Blocker, head: string | undefined): Blocker => {
  const rest = withoutKeys(blocker, "head");
  return head === undefined ? rest : { ...rest, head };
};

/**
 * The keys of queued runs whose blockers have not been read yet.
 * @param queue the board's queue
 */
export const unreadBlockerKeys = (queue: Queue): string[] =>
  queue.entries.filter((entry) => entry.phase === "queued" && entry.blockers === undefined).map((entry) => entry.ticket.key);

/**
 * Record the tracker's state for each finished run it named.
 * @param queue the board's queue
 * @param states the tracker's state for each run, by ticket
 */
export function recordTrackerStates(queue: Queue, states: ReadonlyMap<string, string>): Queue {
  return { ...queue, entries: queue.entries.map((entry) => {
    const state = states.get(entry.ticket.key);
    return state !== undefined && entry.phase === "finished" ? { ...entry, trackerState: state } : entry;
  }) };
}

/**
 * `states` without the tickets whose state `queue` forgot since `asked`, the queue as it was when they were asked for: a person moved such a ticket meanwhile (HEY-206), so the answer may be of the state it left. PURE.
 * @param states the tracker's state for each run, by ticket
 * @param asked the queue when the states were asked for
 * @param queue the queue the states are to be recorded on
 */
export function withoutForgotten(states: ReadonlyMap<string, string>, asked: Queue, queue: Queue): ReadonlyMap<string, string> {
  const known = new Set(asked.entries.filter((entry) => entry.trackerState !== undefined).map(({ ticket }) => ticket.key));
  const forgotten = new Set(queue.entries.filter((entry) => entry.trackerState === undefined && known.has(entry.ticket.key)).map(({ ticket }) => ticket.key));
  return new Map([...states].filter(([key]) => !forgotten.has(key)));
}

/**
 * The finished runs whose ticket the board may complete itself: not declared partial, whose pull requests have all merged or closed with
 * one merged, whatever kind the run's outcome was, and whose ticket the tracker has not finished. PURE.
 * @param queue the board's queue
 */
export function completableRuns(queue: Queue): Entry[] {
  return queue.entries.filter((entry) => entry.phase === "finished" && entry.partial === undefined
    && entry.closedByBoard !== true && !SETTLED.has(entry.trackerState ?? "") && settledByPulls(entry) === "completed");
}
