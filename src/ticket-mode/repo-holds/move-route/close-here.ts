// @ts-check
/** The ticket closed here once its copy is filed: the comment, the Decisions entry, the state, and its run taken off the board. */

import { withoutKeys } from "../../../lib/values/without-keys.ts";
import type { Answer } from "../../board-routes/index.types.ts";
import { whoOf } from "../../board-routes/tracker-write-route/request-checks.ts";
import { recordDecision } from "../../decisions/decision-route.ts";
import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { clearMove,find, isLive } from "../../queue/queue-entries-and-outcomes.ts";
import type { ErrorAnswer } from "../../remote-access/remote-proxy.types.ts";
import { settleRemovals } from "../../removals/removals.ts";
import { dropMoveRecord } from "../move-record.ts";
import type { Move, Step } from "../move-route.types.ts";
import { whyMoved } from "./move-words.ts";
import { runSteps } from "./run-steps.ts";

/** The state a moved ticket is left in unless the call names another: Linear's name for it. */
export const MOVED_STATE = "Canceled";

/**
 * Close the ticket here now its copy is filed. The answer names the new ticket whether or not every step was done.
 *
 * @param move the move under way
 */
export async function finish(move: Move): Promise<Answer> {
  const { deps, key, body, filed } = move;
  const newTicket = withoutKeys(filed, "progress");
  if (hasStarted(deps.store.get(), key)) return [200, { key, filed: newTicket, done: [], byHand: true, failed: `${key} started while it was being filed: stop its run, cancel ${key} and remove it by hand` }];
  const asked = typeof body.state === "string" ? body.state.trim() : MOVED_STATE;
  const state = filed.progress?.state ?? asked;
  const { done, failed } = await runSteps(move, stepsOf(move, state));
  if (failed !== undefined) return [200, { key, filed: newTicket, done, failed }];
  dropMoveRecord(deps.stateDir, key);
  deps.wake();
  return [200, { key, filed: newTicket, state, done }];
}

/**
 * Whether the run of `key` is live, as its hold's release can make it while its ticket is being filed elsewhere. PURE.
 *
 * @param queue the queue as it is now
 * @param key the ticket's key
 */
const hasStarted = (queue: Queue, key: string): boolean => queue.entries.some((entry) => entry.ticket.key === key && isLive(entry));

/**
 * The steps that close the ticket here, in order: comment on it, record the move in its Decisions, move it to `state`, and take its run, when it has one, off the board.
 *
 * @param move the move under way
 * @param state the state the ticket is left in
 */
function stepsOf(move: Move, state: string): readonly Step[] {
  return [
    { name: "comment", run: () => commentMoved(move) },
    { name: "decision", run: () => recordMoved(move) },
    { name: "state", run: () => leaveIn(move, state), state },
    ...(find(move.deps.store.get(), move.key) === undefined ? [] : [{ name: "remove", run: () => takeOff(move) }]),
  ];
}

/**
 * Take the run off the board: Remove for a queued one, Dismiss for a finished one. The record of the run's state move is dropped first, so neither puts the ticket back over the state this move left it in. It is not a person's Remove, so none is recorded.
 * THROWS when the pool cannot.
 *
 * @param move the move under way
 */
async function takeOff(move: Move): Promise<void> {
  const { deps: { store, remove, dismiss }, key } = move;
  const cleared = clearMove(store.get(), key);
  store.set(settleRemovals(cleared));
  await (find(store.get(), key)?.phase === "finished" ? dismiss(key) : remove(key));
}

/**
 * Comment on the ticket with where it went. THROWS when the tracker cannot post or refuses.
 *
 * @param move the move under way
 */
async function commentMoved(move: Move): Promise<void> {
  const { deps: { source }, key, filed } = move;
  if (source.comment === undefined) throw new Error("this tracker cannot post comments");
  await source.comment(key, `Moved to ${filed.key} on ${filed.board}: ${filed.url}`);
}

/**
 * Record the move in the ticket's Decisions. THROWS the route's sentence when it cannot be written.
 *
 * @param move the move under way
 */
async function recordMoved(move: Move): Promise<void> {
  const { deps, key, body, filed } = move;
  const [status, written] = await recordDecision(deps, key, { text: `Moved to ${filed.key} on ${filed.board}: ${whyMoved(filed, filed.board)}`, ...whoOf(body) });
  if (status !== 200) throw new Error((written as ErrorAnswer).error);
}

/**
 * Move the ticket to `state`. THROWS when the tracker cannot or refuses.
 *
 * @param move the move under way
 * @param state the state's name
 */
async function leaveIn(move: Move, state: string): Promise<void> {
  const { deps: { source }, key } = move;
  if (source.setState === undefined) throw new Error("this tracker cannot move a ticket to a named state");
  await source.setState(key, state);
}
