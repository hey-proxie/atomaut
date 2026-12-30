// @ts-check
/** module: the steps of a reopen a breached figure owes: move the ticket, post the readings, queue it */
import { attemptAsync } from "../../../lib/attempt.ts";
import { hasFeatures } from "../../../plugins/has-features.ts";
import { boardGuard } from "../../missing-tickets/board.ts";
import { forgetMissing, GONE, postOnTicket } from "../../missing-tickets/post.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, messageOf, update } from "../../pool/pool-state.ts";
import { dismiss, enqueue, find } from "../../queue/queue-entries-and-outcomes.ts";
import { changeWatches, loadWatches } from "../store.ts";
import type { DoStepJob, Step } from "../sweep.types.ts";
import { reopenComment } from "../text.ts";
import { doesOweReopen, reopened, reopenStepDone } from "../watch.ts";
import type { Watch } from "../watch.types.ts";
import { sayOnce, within } from "./tracker-call.ts";

/** The state a reopened ticket is put in when the board's settings name no working state: the one a team starts its work in. */
const REOPEN_STATE = "Todo";

/**
 * The steps of a reopen, in order: move the ticket, post the readings on it, queue it. Each is owed until its watch records it.
 * @param context the pool the steps act on
 */
const stepsOf = (context: PoolContext): readonly Step[] => [
  { name: "reopen the ticket", owed: ({ state }) => state === "breached", run: (watch) => moveOut(context, watch), record: (watch) => reopened(watch, context.now()) },
  { name: "post the readings", owed: ({ state, commented }) => state === "reopened" && commented !== true, run: (watch) => postReadings(context, watch), record: (watch) => reopenStepDone(watch, "commented") },
  { name: "queue the ticket", owed: ({ state, queued }) => state === "reopened" && queued !== true, run: (watch) => queueReopened(context, watch), record: (watch) => reopenStepDone(watch, "queued") },
];

/**
 * Post the comment with the readings. A tracker that cannot comment has not posted them, so the step stays owed (the watch never reads "readings posted"), and the log says so once.
 * @param context the pool whose tracker gets the comment
 * @param watch the reopened watch whose readings are posted
 */
async function postReadings(context: PoolContext, watch: Watch): Promise<boolean> {
  const { source } = context;
  if (!hasFeatures(source, "comment")) {
    sayOnce(watch.key, `${watch.key}: this tracker cannot post the readings of its reopen as a comment, so the reopen stays owed its readings`);
    return false;
  }
  const comment = () => within(context, `comment on ${watch.key}`, source.comment(watch.key, reopenComment(watch)));
  return (await postOnTicket(boardGuard(context.settings.stateDir, context.now), watch.key, comment)) !== GONE || doesGiveUpReadings(context, watch);
}

/**
 * Whether the readings that cannot be posted are owed no longer (A11-345): the ticket counts as gone for comments and has been completed again, so the fix they asked for is made. A watch that still owed them
 * would never be advanced, and its figure never watched from this close.
 * @param context the pool whose tracker reads the ticket
 * @param watch the reopened watch whose readings were not posted
 */
async function doesGiveUpReadings(context: PoolContext, watch: Watch): Promise<boolean> {
  const ticket = await within(context, `read of ${watch.key}`, context.source.read(watch.key));
  if (ticket?.statusType !== "completed") return false;
  sayOnce(watch.key, `${watch.key}: completed again, and the tracker takes no comment on it, so the readings of its reopen are not posted and its figure is watched from this close`);
  return true;
}

/**
 * Queue a reopened ticket on the saved default model and effort. A ticket already queued is left; a finished run of it is cleared first. True when the ticket is on the queue afterwards.
 * @param context the pool whose queue takes the ticket
 * @param watch the reopened watch whose ticket is queued
 */
async function queueReopened(context: PoolContext, watch: Watch): Promise<boolean> {
  const isRefusal = (why: string): false => { sayOnce(watch.key, `${watch.key}: the board could not queue the reopened ticket: ${why}`); return false; };
  const choice = context.deps.runChoice?.();
  if (choice === undefined) return isRefusal("it has no saved model to queue it on");
  const ticket = await within(context, `read of ${watch.key}`, context.source.read(watch.key));
  if (ticket === null) return isRefusal("the tracker has no such ticket");
  update(context, (queue) => enqueue(dismiss(queue, ticket.key, context.now()), [ticket], { choice, now: context.now() }));
  const entry = find(context.store.get(), ticket.key);
  return (entry !== undefined && entry.phase !== "finished") || isRefusal("a finished run of it is still on the queue");
}

/**
 * Move a breached ticket out of its completed state. True when it was moved, which is read back from the tracker; false, with the reason said, when it was not.
 * It moves only a ticket still in the state it names, so a person's move is never undone. A ticket just read and moved is not gone, so its mark is dropped: comments refused while it was archived may have left one,
 * which would keep the readings off it (A11-345).
 * @param context the pool whose tracker moves the ticket
 * @param watch the breached watch whose ticket is moved
 */
async function moveOut(context: PoolContext, watch: Watch): Promise<boolean> {
  const { source, settings } = context;
  const isRefusal = (why: string): false => { sayOnce(watch.key, `${watch.key}: its figure breached and the board could not reopen it: ${why}`); return false; };
  if (source.restoreState === undefined) return isRefusal("this tracker cannot move a ticket out of its completed state");
  const ticket = await within(context, `read of ${watch.key}`, source.read(watch.key));
  if (ticket === null) return isRefusal("the tracker has no such ticket");
  const note = await within(context, `move of ${watch.key}`, source.restoreState(watch.key, { from: settings.workingState ?? REOPEN_STATE, to: ticket.status }));
  const after = await within(context, `read of ${watch.key}`, source.read(watch.key));
  if (after === null || after.status === ticket.status) return isRefusal(note ?? `it is still ${ticket.status}`);
  forgetMissing(boardGuard(settings.stateDir, context.now), watch.key);
  return true;
}

/**
 * Finish the reopen each watch of `path` owes.
 * @param context the pool the reopen steps act on
 * @param path the watches file the owed reopens are read from
 */
export async function reopenOwed(context: PoolContext, path: string): Promise<void> {
  const owed = Object.values(loadWatches(path).watches).filter(doesOweReopen);
  for (const { key } of owed) {
    for (const step of stepsOf(context)) await doStep({ path, key, step });
  }
}

/**
 * Do `step` for `key` if it is owed, recording it when it is done. A step that failed is logged and tried again at the next refresh.
 * The recording keeps a finished step from being done twice.
 * @param job the step to do
 * @param job.path the watches file the watch is read from and recorded in
 * @param job.key the key of the watch's ticket
 * @param job.step the step of the reopen to do
 */
async function doStep(job: DoStepJob): Promise<void> {
  const { path, key, step } = job;
  const watch = loadWatches(path).watches[key];
  if (watch === undefined || !step.owed(watch)) return;
  const done = await attemptAsync(async () => {
    if (await step.run(watch)) changeWatches(path, (file) => ({ watches: { ...file.watches, [key]: step.record(file.watches[key] ?? watch) } }));
  });
  if (!done.ok) log(`${key}: the board could not ${step.name}, and tries again at the next refresh: ${messageOf(done.error)}`);
}
