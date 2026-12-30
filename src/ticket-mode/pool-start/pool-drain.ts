// @ts-check
import { homedir } from "node:os";

import { herdrReason } from "../../agents/herdr-agents.ts";
import { defaultServiceDependencies, runAutoUpdateNow } from "../../install/service.ts";
import { isHoldStanding, readBootId, readRebootHold, rebootHoldPath } from "../../install/update/reboot-hold.ts";
import { drainPath, readDrain, writeDrain } from "../../install/update/update-drain.ts";
import type { Drain, DrainRecord } from "../../install/update/update-drain.types.ts";
import { attempt, attemptAsync } from "../../lib/attempt.ts";
import { clockOf } from "../board-view/run-view/update-banner.ts";
import type { UpdateNote } from "../board-view/run-view/update-banner.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { HERDR_CALL_MS, herdrRefusal } from "../pool/pool-herdr.ts";
import { forgetRun, log, messageOf, runPlace, update } from "../pool/pool-state.ts";
import { endPublish, endWriter, retryWriterOnce } from "../pool-tracker/pool-board-runs.ts";
import { liveRunCount } from "../queue/live-runs.ts";
import type { Entry, Queue, WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { isLive, isWriterLive, LIVE } from "../queue/queue-entries-and-outcomes.ts";
import { requeueForUpdate } from "../queue/queue-pins.ts";
import { writerFailed } from "../queue-store/queue.ts";
import type { DrainStore } from "./pool-drain.types.ts";

export const defaultDrainStore = (): DrainStore => {
  const path = drainPath(process.env, homedir());
  return { read: () => readDrain(path), write: (record) => writeDrain(path, record) };
};

/** Starts the auto-update service now. A refusal is said and never thrown: the timer applies the update at its next run all the same. */
export const defaultStartUpdate = (): void => {
  const started = attempt(() => runAutoUpdateNow(defaultServiceDependencies()));
  if (!started.ok) log(`the update could not be started now (${messageOf(started.error)}); the next timer run applies it`);
};

const storeOf = (context: PoolContext): DrainStore => context.deps.drain ?? defaultDrainStore();

/**
 * Whether a drain record stands. One that cannot be read counts as standing: a corrupt file must not let a run start into an update, and `doctor` says the file is wrong. PURE apart from the read.
 * The update command writes the record when a breaking release waits on live runs, and while it stands `fill` starts nothing.
 * @param context the pool's context, whose drain store is read
 */
export function isDraining(context: PoolContext): boolean {
  return storeOf(context).read().kind !== "none";
}

/** The pools that have said their reboot hold cannot be read. */
const unreadableHoldSaid = new WeakSet<PoolContext>();

/**
 * Whether a drained kernel reboot holds the board's starts (HEY-344). A record that cannot be read does NOT hold, unlike an update's: nothing would repair it, and the reboot looks for live runs itself.
 * @param context the pool's context: its state directory, clock and boot id
 */
export function isRebootHeld(context: PoolContext): boolean {
  const read = readRebootHold(rebootHoldPath(context.settings.stateDir));
  if (read.kind === "unreadable" && !unreadableHoldSaid.has(context)) {
    unreadableHoldSaid.add(context);
    log(`the reboot hold does not hold the board: ${read.why}`);
  }
  if (read.kind !== "held") return false;
  const bootId = (context.deps.restartReads?.bootId ?? readBootId)();
  return isHoldStanding(read.hold, context.now(), typeof bootId === "string" ? bootId : null);
}

/**
 * With a drain record whose deadline has passed and a run still live, stops every live run and queues it again, records it in the drain record, and starts the update. Nothing happens before the deadline,
 * with no record, or with no live run. A record that cannot be read has no deadline to read, so it forces nothing.
 * The instance owns its queue, so it stops and queues the runs itself, and the update command only reads the record. The deadline is `tickets.updateMaxDeferHours` after the update began. It returns null when nothing is due, so a pass with no update draining awaits nothing and takes no turn of the event loop (A11-282).
 * @param context the pool's context: its clock, its queue and the drain store
 */
export function forceDrain(context: PoolContext): Promise<void> | null {
  const { now, store } = context;
  const read = storeOf(context).read();
  if (read.kind !== "draining") return null;
  const { entries, publish, writers = [] } = store.get();
  const live = entries.some(isLive) || (publish !== undefined && LIVE.has(publish.phase)) || writers.some(isWriterLive);
  return !live || now() < Date.parse(read.record.deadline) ? null : stopForUpdate(context, read.record);
}

/**
 * Stops the live runs, writes the record back with `forcedAt` and the stopped runs, and starts the update at once, rather than at the timer's next run.
 * @param context the pool's context
 * @param record the drain record whose deadline has passed
 */
async function stopForUpdate(context: PoolContext, record: DrainRecord): Promise<void> {
  const { now } = context;
  const drain = storeOf(context);
  const stopped = await stopLiveRuns(context, record.target, clockOf(now()));
  log(`stopping ${stopped.length} ${stopped.length === 1 ? "run" : "runs"} for the update to ${record.target} (${stopped.join(", ")}): the wait of the update ended at ${record.deadline}`);
  drain.write({ ...record, forcedAt: record.forcedAt ?? new Date(now()).toISOString(), stopped: [...new Set([...record.stopped, ...stopped])] });
  (context.deps.startUpdate ?? defaultStartUpdate)();
}

/**
 * The keys of the tickets whose run is stopped, and the others stopped: the publish run and the new-ticket runs, which have no ticket to queue again. Each close is asked without holding the loop, so the queue moves between two runs.
 * @param context the pool's context
 * @param target the version the update goes to
 * @param at the time of the stop, for the log
 */
async function stopLiveRuns(context: PoolContext, target: string, at: string): Promise<string[]> {
  const stopped = await stopLiveEntries(context, target);
  const { store } = context;
  const { publish } = store.get();
  if (publish !== undefined && LIVE.has(publish.phase)) {
    endPublish(context, publish, { failure: `stopped for the update to ${target} at ${at}: publish again` });
    stopped.push("the publish run");
  }
  const liveWriters = (store.get().writers ?? []).filter(isWriterLive);
  for (const run of liveWriters) stopped.push(stopWriter(context, run, `stopped for the update to ${target} at ${at}`));
  return stopped;
}

/**
 * Stops each live run that holds a ticket, and returns the keys of the tickets stopped.
 * @param context the pool's context
 * @param target the version the update goes to
 */
async function stopLiveEntries(context: PoolContext, target: string): Promise<string[]> {
  const { store } = context;
  const stopped: string[] = [];
  const liveEntries = store.get().entries.filter(isLive);
  for (const listed of liveEntries) {
    const entry = store.get().entries.find((each) => each.ticket.key === listed.ticket.key);
    if (entry !== undefined && isLive(entry) && await didStopEntry(context, entry, target)) stopped.push(entry.ticket.key);
  }
  return stopped;
}

/**
 * Stops one live new-ticket run: a running one is ended, a waiting one fails and is retried once. Returns its name for the log.
 * @param context the pool's context
 * @param run the live new-ticket run
 * @param failure what the run is failed with
 */
function stopWriter(context: PoolContext, run: WriterRun, failure: string): string {
  if (run.phase === "running") endWriter(context, run, failure);
  else {
    update(context, (queue) => writerFailed(queue, run.id, { failure, now: context.now() }));
    retryWriterOnce(context, run.id, null);
  }
  return `new-ticket run ${run.id}`;
}

/**
 * Stop one live run's agent and record that it was stopped for the update: its workspace is closed, and the run is queued again with the session its agent had. False when the workspace would not close. The close was asked without holding the loop: a run that ended or was stopped meanwhile was not stopped for the update. The update command deletes the record once no live run is left, and the restarted instance starts the queued runs as rounds.
 * @param context the pool's context
 * @param entry the live run to stop
 * @param target the version the update goes to
 */
async function didStopEntry(context: PoolContext, entry: Entry, target: string): Promise<boolean> {
  const { claudeSessions, now } = context;
  if (!await isClosedOrGone(context, entry, "for the update") || context.store.get().entries.every((each) => !(each.ticket.key === entry.ticket.key && isLive(each)))) return false;
  const id = entry.workspace === undefined ? undefined : claudeSessions.get(entry.workspace);
  forgetRun(context, runPlace(context, entry).name);
  update(context, (queue) => requeueForUpdate(queue, entry.ticket.key, { target, now: now(), session: id }));
  return true;
}

/**
 * Close a run's workspace, to stop it `forWhat` (the log's words: "for the update"). True when it is closed or already gone; false, said in the log, when herdr refuses for another reason: the agent may still be
 * running, so the run is not queued again beside it, and the next tick tries again. It is asked without holding the loop (A11-282): a close takes 250 ms to 1 s, and the board thread answers every write meanwhile.
 * @param context the pool's context, whose herdr call closes the workspace
 * @param entry the run whose workspace is closed
 * @param forWhat what the close is for, in the log's words
 */
export async function isClosedOrGone(context: PoolContext, entry: Entry, forWhat: string): Promise<boolean> {
  const { workspace } = entry;
  if (workspace === undefined) return true;
  const closed = await attemptAsync(() => context.herdrCall(["--session", context.session.session, "workspace", "close", workspace], HERDR_CALL_MS));
  if (closed.ok) return true;
  return wasGoneWhenRefused(entry, forWhat, closed.error);
}

/**
 * Whether a refused close means the workspace is already gone (true). Otherwise the refusal is logged and false is returned.
 * @param entry the run whose workspace would not close
 * @param forWhat what the close is for, in the log's words
 * @param error what the close threw
 */
function wasGoneWhenRefused(entry: Entry, forWhat: string, error: unknown): boolean {
  const why = `${herdrRefusal(error)} ${herdrReason(error)}`;
  if (/not_found|not found/i.test(why)) return true;
  log(`${entry.ticket.key}: its workspace ${entry.workspace} would not close ${forWhat} (${why.trim()}), so it is left running and tried again`);
  return false;
}


/**
 * What the board is told of a draining update (A11-169), or null when none drains (and when the record cannot be read: the pool starts nothing then, and `doctor` says the file is wrong). `finishing` is the
 * runs still live, a batch counting once, as `update` counts them.
 * @param drain the drain read from the record
 * @param queue the queue whose live runs are counted
 */
export function updateNoteOf(drain: Drain, queue: Queue): UpdateNote | null {
  if (drain.kind !== "draining") return null;
  const { record } = drain;
  return { target: record.target, deadline: Date.parse(record.deadline), finishing: liveRunCount(queue), forced: record.forcedAt !== undefined, stopped: record.stopped.length };
}
