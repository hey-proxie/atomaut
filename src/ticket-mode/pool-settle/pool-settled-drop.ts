import { withinTime } from "../../install/time-limit.ts";
import type { PullState } from "../../plugins/contracts/tracker-records.types.ts";
import { passOfRun } from "../board-view/steps/plan-steps/card-lines.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { type Entry, find, remove, SETTLED } from "../queue/queue-entries-and-outcomes.ts";
import { isQueuedRound, logRoundDropped, roundSettled, settleRoundPulls } from "../queue/rounds/queue-round-pulls.ts";
import { settleRemovals } from "../removals/removals.ts";
import { readStates } from "./pool-round-pulls.ts";
import type { StateTypes } from "./pool-settled-drop.types.ts";

/** The tracker states that say nobody wants a repeating step's next pass, or what remains of a merged partial run: not Done, which the tracker's integration sets on a partial pull request's merge (A11-178). */
const ABANDONED: ReadonlySet<string> = new Set(["canceled", "duplicate"]);

/**
 * The entries whose ticket is not Done, Canceled or a duplicate (HEY-158). Each other entry is taken off the queue, with the run log's `removed` event and a line in the board's log: starting it would hold a slot and the
 * host's budget for work nobody wants. Talk sessions are not checked, as they resume a finished run at a person's request and start no work. A queued pass of a repeating step, a run for what remains of a merged partial one (HEY-225) and a person's Respond on a partial run (HEY-206) are taken off for a Canceled or duplicate ticket only (HEY-301), the Respond also for a Done one once its pull requests have all ended. Nor is another later step of a partial run checked, nor a round on one that holds its next step: the tracker's integration completes a ticket when a step's pull request merges, and the start puts such a ticket back (A11-178, `undoEarlyCompletion`), so its Done is no sign that nobody wants the step. Never throws: a state that cannot be read within `context.readMs` says so and
 * keeps every entry, so a tracker outage never holds the board (A11-364). `context` is the pool's context and `entries` the queued runs about to start.
 * @param context the pool's context, which gives the read's time limit
 * @param entries the queued runs about to start
 */
export async function withoutSettled(context: PoolContext, entries: readonly Entry[]): Promise<Entry[]> {
  const keys = entries.filter((entry) => droppedIn(entry).size > 0 || isPersonsPartialRound(entry)).map(({ ticket }) => ticket.key);
  if (keys.length === 0) return [...entries];
  const types = await readTypes(context, keys);
  if (types === undefined) return [...entries];
  const settled = new Set<string>();
  for (const entry of entries) if (await isUnwanted(context, entry, types.get(entry.ticket.key) ?? "")) settled.add(entry.ticket.key);
  const dropped = entries.filter(({ ticket }) => settled.has(ticket.key));
  for (const entry of dropped) await dropEntry(context, entry, types.get(entry.ticket.key) ?? "");
  return entries.filter(({ ticket }) => !settled.has(ticket.key));
}

/**
 * Whether `entry` is taken off the queue for a ticket of the state type `type`: one of {@link droppedIn}, or a Completed one for a person's round on a partial run whose pull requests have all ended since the press (HEY-206), which leaves nothing to answer.
 * @param context the pool's context
 * @param entry the queued run
 * @param type the ticket's state type in the tracker
 */
async function isUnwanted(context: PoolContext, entry: Entry, type: string): Promise<boolean> {
  if (droppedIn(entry).has(type)) return true;
  return type === "completed" && isPersonsPartialRound(entry) && haveAllEnded(entry, await readStates(context, entry));
}

/** Whether `entry` is a round a person asked for with Respond on a partial run. PURE. */
const isPersonsPartialRound = (entry: Entry): boolean => entry.asked === true && entry.partial !== undefined && entry.afterRound === undefined;

/** Whether `states` says that every pull request of the round `entry` merged or closed. One it cannot say of has not. PURE. */
const haveAllEnded = (entry: Entry, states: Readonly<Record<string, PullState>>): boolean => openPulls(entry).every(({ url }) => states[url] === "merged" || states[url] === "closed");

/** The ticket states that take `entry` off the queue instead of starting it: none for a talk session, a round that holds its next step or a later step of a partial run, and {@link ABANDONED} for a pass of a repeating step, a continuation of a partial run (HEY-225) or a person's Respond on a partial run (HEY-206). PURE. */
function droppedIn(entry: Entry): ReadonlySet<string> {
  if (entry.talk === true || entry.afterRound !== undefined) return new Set();
  if (passOfRun(entry) !== null || entry.continues !== undefined) return ABANDONED;
  if ((entry.steps ?? []).length > 0) return new Set();
  return isPersonsPartialRound(entry) ? ABANDONED : SETTLED;
}

/**
 * The state type of each of `keys`, or undefined, after saying why, when the tracker could not tell within `context.readMs`.
 * @param context the pool's context, which gives the read's time limit
 * @param keys the tickets' keys
 */
async function readTypes(context: PoolContext, keys: readonly string[]): Promise<StateTypes | undefined> {
  try {
    return await withinTime(context.readMs, `the tracker's read of the state of ${keys.join(", ")}`, stateTypesOf(context, keys));
  } catch (error) {
    for (const key of keys) log(`${key}: the board could not read its state before the start (${messageOf(error).split("\n", 1)[0]}), so it starts as queued`);
    return undefined;
  }
}

/**
 * Take `entry` off the pool's queue, and say its ticket is `type` in the tracker. A round is read first (HEY-305): the tracker completes a ticket as its pull request merges, and a round removed for that would go with nothing said of what it was
 * for. One whose pull requests all ended is dropped as the watch drops it; one with a pull request merged or unread is removed with its `round-dropped` event.
 * @param context the pool's context
 * @param entry the queued run to drop
 * @param type the ticket's state type in the tracker
 */
async function dropEntry(context: PoolContext, entry: Entry, type: string): Promise<void> {
  const { key } = entry.ticket;
  const states = isQueuedRound(entry) ? await readStates(context, entry) : null;
  if (states !== null && isHandledAsRound(context, key, states)) return;
  const unsaid = states !== null && canHaveMerged(entry, states) ? states : null;
  update(context, (queue) => {
    const recorded = settleRemovals(queue);
    return remove(unsaid === null ? recorded : logRoundDropped(recorded, entry, { states: unsaid, now: context.now() }), key, context.now());
  });
  log(`${key}: its ticket is ${type} in the tracker, so the board dropped its queued run instead of starting it`);
}

/**
 * Whether nothing is left to remove for the round of `key` on the board: the watch dropped it while `states` were read, or it is dropped now.
 * @param context the pool's context
 * @param key the ticket's key
 * @param states the state of each pull request of the round, by URL
 */
const isHandledAsRound = (context: PoolContext, key: string, states: Readonly<Record<string, PullState>>): boolean => !isStillQueuedRound(context, key) || wasDroppedAsRound(context, key, states);

/**
 * Whether the queued round of `key` on the board was dropped, as `states` says all its pull requests ended.
 * @param context the pool's context
 * @param key the ticket's key
 * @param states the state of each pull request of the round, by URL
 */
function wasDroppedAsRound(context: PoolContext, key: string, states: Readonly<Record<string, PullState>>): boolean {
  if (roundSettled(context.store.get(), key, states)?.dropped !== true) return false;
  update(context, (queue) => settleRoundPulls(queue, key, { states, now: context.now() }));
  log(`${key}: the pull requests of its queued round merged or closed, so the round was dropped instead of started`);
  return true;
}

/**
 * Whether `key` on the board is still a queued round: the watch may have dropped it while its pull requests were read.
 * @param context the pool's context
 * @param key the ticket's key
 */
function isStillQueuedRound(context: PoolContext, key: string): boolean {
  const current = find(context.store.get(), key);
  return current !== undefined && isQueuedRound(current);
}

/** Whether a pull request of the round `entry` merged, or `states` cannot say that it did not. PURE. */
const canHaveMerged = (entry: Entry, states: Readonly<Record<string, PullState>>): boolean => openPulls(entry).some(({ url }) => states[url] === "merged" || states[url] === undefined);

/**
 * The state type of each of `keys`, in one call when the tracker's source has it, else one read each. A key the tracker does not know has none.
 * @param context the pool's context, which gives the tracker's source
 * @param keys the tickets' keys
 */
async function stateTypesOf(context: PoolContext, keys: readonly string[]): Promise<StateTypes> {
  const { source } = context;
  if (source.stateTypes !== undefined) return source.stateTypes(keys);
  return new Map(await Promise.all(keys.map(async (key) => {
    const ticket = await source.read(key);
    return [key, ticket?.statusType] as const;
  })));
}
