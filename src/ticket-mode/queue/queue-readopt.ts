// @ts-check
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { listedOpenPulls } from "../board-view/pull-requests/listed-pulls.ts";
import { FAILED_RETRY, isFallbackLeft, replacedThisStart, withFallback } from "../outside-calls/fallback-once.ts";
import { retry } from "./person-actions/queue-retry.ts";
import type { Entry, Outcome, Queue } from "./queue-entries-and-outcomes.ts";
import { find, replace } from "./queue-entries-and-outcomes.ts";
import { requeueStopped } from "./queue-pins.ts";
import type { AdoptedPane, CrashedEntry, LostRequeue } from "./queue-readopt.types.ts";
import { finish, markRunning } from "./queue-transitions.ts";
import { logEvent } from "./run-log.ts";

/** How a run is ended when its herdr workspace is gone after a restart. */
export const LOST_IN_RESTART: Outcome = { kind: "crashed", reason: "lost in a restart: its herdr workspace is gone" };

/**
 * Whether a lost run goes back on the queue: a work or planning run (a review round has its pull requests, a talk session is a person's) with no pull request ON RECORD, which was not queued again by a restart already.
 * A live run records its pull requests only when it ends, so one the worker opened before the restart is not seen here: the brief of the run queued again lists the ticket's pull requests. PURE.
 * A run whose pane is gone is lost, and queued again once when the board has no pull request on record. The mark `lostInRestart` rides the entry through a start and a second end, which all spread it, and is dropped only by a rebuild (a person's Retry, a review round).
 * @param entry the run
 */
export const doesRequeueOnLoss = (entry: Entry): boolean =>
  entry.review === undefined && entry.talk !== true && entry.lostInRestart === undefined && listedOpenPulls(entry).length === 0;

/**
 * A run caught `starting` by a restart, whose pane herdr lists: it is running in that workspace and pane, and the card says it was taken back. A run that is no longer starting is left alone. PURE.
 * Its herdr name is fixed before it opens anything, so the pool finds it by that name, since it has no workspace on record yet.
 * @param queue the queue the pool holds
 * @param key the run's ticket key
 * @param options the herdr workspace and pane the run is in, and the board's clock
 * @param options.workspace the herdr workspace the pool found the run in
 * @param options.pane the pane the run is in
 * @param options.now the board's clock
 */
export function adoptStarting(queue: Queue, key: string, { workspace, pane, now }: AdoptedPane): Queue {
  if (find(queue, key)?.phase !== "starting") return queue;
  return replace(markRunning(queue, key, { workspace, pane }), key, (entry) => ({ ...entry, readopted: { at: now, from: "starting" } }));
}

/** Whether `entry` is a finished run that ended `crashed` and holds no workspace. PURE. */
const isCrashedWithNoWorkspace = (entry: Entry): entry is CrashedEntry => entry.phase === "finished" && entry.outcome?.kind === "crashed" && entry.workspace === undefined;

/**
 * A run the board marked crashed whose worker herdr lists working: it is running again in that workspace and pane, and the card says what it had been marked. Its outcome and end time go, since it did not end; its
 * pull requests and the rest of its record stay. Only a finished run that ended `crashed` and holds no workspace is taken back, and the log says it resumed. PURE.
 * What the end recorded goes as it does when a person answers a parked run (`markResumed`), since the tracker state, the pull request states and heads, and a hand-back belong to the outcome it replaces.
 * @param queue the queue the pool holds
 * @param key the run's ticket key
 * @param options the herdr workspace the run's worker is listed in, the pane the run is in, and the board's clock
 * @param options.workspace the herdr workspace the run's worker is listed in
 * @param options.pane the pane the run is in
 * @param options.now the board's clock
 */
export function adoptCrashed(queue: Queue, key: string, { workspace, pane, now }: AdoptedPane): Queue {
  const entry = find(queue, key);
  if (entry === undefined || !isCrashedWithNoWorkspace(entry)) return queue;
  const rest = withoutKeys(entry, "outcome", "finishedAt", "lastTerminal", "trackerState", "pullStates", "outcomeHeads", "outcomeBlocks", "pullHeads", "handedBack", "crashRetry");
  const { reason } = entry.outcome;
  const adopted = replace(queue, key, () => ({ ...rest, phase: "running", workspace, pane, seenWorking: true, readopted: { at: now, from: "crashed", reason } }));
  return logEvent(adopted, key, { at: now, body: { kind: "resumed" } });
}

/**
 * What a start records before its agent is open, and which a new start records again. A talk session keeps its pin of the version folder: its resumed session's hooks name that folder.
 * @param entry the run
 */
const startRecords = (entry: Entry): readonly (keyof Entry)[] =>
  [...(entry.talk === true ? [] : ["worker", "toolRoot", "toolVersion", "pluginCopy"] as const), "readopted", "plannedSteps", "currentStep"];

/**
 * Whether a restart that finds no agent of the run in herdr has nothing to lose: the run was starting, or running with no workspace on record, so its agent was never open. PURE.
 * @param entry the run
 */
export const isAgentNotOpened = (entry: Entry): boolean => entry.phase === "starting" || (entry.phase === "running" && entry.workspace === undefined);

/**
 * A run caught `starting` by a restart, or `running` with no workspace yet, whose agent herdr does not list: it had opened nothing, so it goes back on the queue as it was (A11-294) -- the same ticket, plan and round (`review`, `feedback`,
 * `asked`), without what its start recorded -- and the log says a restart queued it again. Any other run is left alone. PURE.
 * A run lost in a restart before keeps its mark at this queueing, so its brief still says its worktree holds the earlier run's work.
 * @param queue the queue the pool holds
 * @param key the run's ticket key
 * @param now the board's clock
 */
export function requeueStarting(queue: Queue, key: string, now: number): Queue {
  const entry = find(queue, key);
  if (entry === undefined || !isAgentNotOpened(entry)) return queue;
  const record = { ...(entry.lostInRestart !== undefined && { lostInRestart: { at: now } }), ...freshAgentAgain(entry, now) };
  return requeueStopped(queue, key, { now: now, why: "restart", record, drops: startRecords(entry) });
}

/** The run `entry`, a fresh agent the board put in place of a stuck one (A11-490), caught by a restart before it opened, keeps its mark at this queueing (`now`), so the start that opens it resumes no session and its brief says why. PURE. */
const freshAgentAgain = (entry: Entry, now: number): Pick<Entry, "freshAgent"> => {
  const why = replacedThisStart(entry);
  return why === undefined ? {} : { freshAgent: { why, at: now } };
};

/**
 * A live run's herdr workspace is gone after a restart: it ends `crashed`, "lost in a restart", and goes back on the queue once when {@link doesRequeueOnLoss}, at its FRONT (A11-279): it was running, so it starts again before
 * any run of its priority that was only waiting (HEY-276), and its brief says its worktree holds the earlier run's work. The fallbacks the ticket has taken stay taken (A11-494): only a person's Retry gives them back. A run lost a second time is
 * queued again the same way once more, as the ticket's one automatic retry after a failure ({@link doesRequeueOnSecondLoss}), and a third loss ends it. PURE.
 * Herdr, not the queue file, says whether a run survived a restart.
 * @param queue the queue the pool holds
 * @param key the run's ticket key
 * @param now the board's clock
 */
export function loseInRestart(queue: Queue, key: string, now: number): Queue {
  const entry = find(queue, key);
  if (entry === undefined) return queue;
  const ended = finish(queue, key, { outcome: LOST_IN_RESTART, now });
  if (doesRequeueOnLoss(entry)) return requeueLost(ended, { key, now, why: "retry", fallbacks: entry.fallbacks });
  if (doesRequeueOnSecondLoss(entry)) return requeueLost(ended, { key, now, why: "fallback", fallbacks: withFallback({ fallbacks: entry.fallbacks }, FAILED_RETRY).fallbacks });
  return ended;
}

/** Whether the run of `entry`, lost in a restart a second time, is queued again as the ticket's one automatic retry after a failure (A11-494): it would have been on its first loss, and the ticket has not used that retry. PURE. */
export const doesRequeueOnSecondLoss = (entry: Entry): boolean =>
  entry.lostInRestart !== undefined && doesRequeueOnLoss({ ...entry, lostInRestart: undefined }) && isFallbackLeft(entry, FAILED_RETRY);

/** The `ended` queue with the run `lost` names queued again at the front, marked lost at its time, with the fallbacks it keeps. PURE. */
function requeueLost(ended: Queue, lost: LostRequeue): Queue {
  const { key, now, why, fallbacks } = lost;
  const queued = replace(retry(ended, key, { now, why, by: "board" }), key, (entry) => (entry.phase === "queued" ? { ...entry, ...(fallbacks !== undefined && { fallbacks }), lostInRestart: { at: now }, interruptedAt: now } : entry));
  return toFront(queued, key, now);
}

/**
 * The queue with ticket `key`'s entry moved to the front, the order equal runs start in: behind the runs this same restart (`now`) already lost and moved there, so the runs it lost start in the order the queue held
 * them, a batch's tickets included. PURE.
 * @param queue the queue the pool holds
 * @param key the ticket key of the entry to move
 * @param now the board's clock
 */
function toFront(queue: Queue, key: string, now: number): Queue {
  const entry = find(queue, key);
  if (entry === undefined) return queue;
  const others = queue.entries.filter((entry) => entry.ticket.key !== key);
  const lostNow = others.findIndex((entry) => !(entry.phase === "queued" && entry.lostInRestart?.at === now));
  const at = lostNow === -1 ? others.length : lostNow;
  return { ...queue, entries: [...others.slice(0, at), entry, ...others.slice(at)] };
}

/**
 * When a restart lost the run this queued entry starts again, or undefined: only while it is still the queueing the loss made (its `queuedAt` is the loss's), so a run lost once and later stopped and queued again for
 * another reason is not told of the old loss in its next brief. PURE.
 * @param entry the queued run's entry
 * @param entry.lostInRestart the mark a restart left on the run
 * @param entry.queuedAt when the run was queued
 */
export const lostBeforeThisStart = ({ lostInRestart, queuedAt }: Entry): number | undefined => (lostInRestart?.at === queuedAt ? lostInRestart?.at : undefined);

/**
 * How many runs are still `starting` (A11-294): their agent is not open yet, so a restart of the board in this moment finds nothing of them in herdr. A batch's tickets are one run, and the publish run and the new-ticket runs
 * count while they start. `update` reads it to hold a restart back for a moment. PURE.
 * @param queue the queue the pool holds
 */
export function startingRunCount(queue: Queue): number {
  const runs = new Set(queue.entries.filter((entry) => entry.phase === "starting").map((entry) => entry.batch === undefined ? `ticket:${entry.ticket.key}` : `batch:${entry.batch}`));
  return runs.size + (queue.publish?.phase === "starting" ? 1 : 0) + (queue.writers ?? []).filter((run) => run.phase === "starting").length;
}
