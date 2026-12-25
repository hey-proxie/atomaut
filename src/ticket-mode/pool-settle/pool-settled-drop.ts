import { passOfRun } from "../board-view/plan-steps.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { readStates } from "./pool-round-pulls.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { isQueuedRound, logRoundDropped, roundSettled, settleRoundPulls } from "../queue/queue-round-pulls.ts";
import { type Entry, find, remove, SETTLED } from "../queue/queue-entries-and-outcomes.ts";
import type { PullState } from "../ticket-source/source.ts";
import { withinTime } from "../../install/time-limit.ts";

type StateTypes = ReadonlyMap<string, string | undefined>;

/** The tracker states that say nobody wants a repeating step's next pass, or what remains of a merged partial run: not Done, which the tracker's integration sets on a partial pull request's merge (A11-178). */
const ABANDONED: ReadonlySet<string> = new Set(["canceled", "duplicate"]);

/**
 * The entries whose ticket is not Done, Canceled or a duplicate (HEY-158). Each other entry is taken off the queue, with the run log's `removed` event and a line in the board's log: starting it would hold a slot and the
 * host's budget for work nobody wants. Talk sessions are not checked, as they resume a finished run at a person's request and start no work. A queued pass of a repeating step, and a run for what remains of a merged partial one (HEY-225), are taken off for a Canceled or duplicate ticket only (HEY-301). Nor is another later step of a partial run checked, nor a round on one that holds its next step: the tracker's integration completes a ticket when a step's pull request merges, and the start puts such a ticket back (A11-178, `undoEarlyCompletion`), so its Done is no sign that nobody wants the step. Never throws: a state that cannot be read within `ctx.readMs` says so and
 * keeps every entry, so a tracker outage never holds the board (A11-364). `ctx` is the pool's context and `entries` the queued runs about to start.
 */
export async function withoutSettled(ctx: PoolContext, entries: readonly Entry[]): Promise<Entry[]> {
  const keys = entries.filter((entry) => droppedIn(entry).size > 0).map(({ ticket }) => ticket.key);
  if (keys.length === 0) return [...entries];
  const types = await readTypes(ctx, keys);
  if (types === undefined) return [...entries];
  const settled = new Set(entries.filter((entry) => droppedIn(entry).has(types.get(entry.ticket.key) ?? "")).map(({ ticket }) => ticket.key));
  for (const entry of entries.filter(({ ticket }) => settled.has(ticket.key))) await dropEntry(ctx, entry, types.get(entry.ticket.key) ?? "");
  return entries.filter(({ ticket }) => !settled.has(ticket.key));
}

/** The ticket states that take `entry` off the queue instead of starting it: none for a talk session, a round that holds its next step or a later step of a partial run, and {@link ABANDONED} for a pass of a repeating step or a continuation of a partial run (HEY-225). PURE. */
function droppedIn(entry: Entry): ReadonlySet<string> {
  if (entry.talk === true || entry.afterRound !== undefined) return new Set();
  if (passOfRun(entry) !== null || entry.continues !== undefined) return ABANDONED;
  return (entry.steps ?? []).length === 0 ? SETTLED : new Set();
}

/** The state type of each of `keys`, or undefined, after saying why, when the tracker could not tell within `ctx.readMs`; `ctx` is the pool's context. */
async function readTypes(ctx: PoolContext, keys: readonly string[]): Promise<StateTypes | undefined> {
  try {
    return await withinTime(ctx.readMs, `the tracker's read of the state of ${keys.join(", ")}`, stateTypesOf(ctx, keys));
  } catch (err) {
    for (const key of keys) log(`${key}: the board could not read its state before the start (${messageOf(err).split("\n")[0]}), so it starts as queued`);
    return undefined;
  }
}

/**
 * Take `entry` off `ctx`'s queue, and say its ticket is `type` in the tracker. A round is read first (HEY-305): the tracker completes a ticket as its pull request merges, and a round removed for that would go with nothing said of what it was
 * for. One whose pull requests all ended is dropped as the watch drops it; one with a pull request merged or unread is removed with its `round-dropped` event.
 */
async function dropEntry(ctx: PoolContext, entry: Entry, type: string): Promise<void> {
  const { key } = entry.ticket;
  const states = isQueuedRound(entry) ? await readStates(ctx, entry) : null;
  if (states !== null && handledAsRound(ctx, key, states)) return;
  const unsaid = states !== null && mayHaveMerged(entry, states) ? states : null;
  update(ctx, (queue) => remove(unsaid === null ? queue : logRoundDropped(queue, entry, { states: unsaid, now: ctx.now() }), key, ctx.now()));
  log(`${key}: its ticket is ${type} in the tracker, so the board dropped its queued run instead of starting it`);
}

/** Whether nothing is left to remove for the round of `key` on the board `ctx`: the watch dropped it while `states` were read, or it is dropped now. */
const handledAsRound = (ctx: PoolContext, key: string, states: Readonly<Record<string, PullState>>): boolean => !isStillQueuedRound(ctx, key) || droppedAsRound(ctx, key, states);

/** Whether the queued round of `key` on the board `ctx` was dropped, as `states` says all its pull requests ended. */
function droppedAsRound(ctx: PoolContext, key: string, states: Readonly<Record<string, PullState>>): boolean {
  if (roundSettled(ctx.store.get(), key, states)?.dropped !== true) return false;
  update(ctx, (queue) => settleRoundPulls(queue, key, { states, now: ctx.now() }));
  log(`${key}: the pull requests of its queued round merged or closed, so the round was dropped instead of started`);
  return true;
}

/** Whether `key` on the board `ctx` is still a queued round: the watch may have dropped it while its pull requests were read. */
function isStillQueuedRound(ctx: PoolContext, key: string): boolean {
  const current = find(ctx.store.get(), key);
  return current !== undefined && isQueuedRound(current);
}

/** Whether a pull request of the round `entry` merged, or `states` cannot say that it did not. PURE. */
const mayHaveMerged = (entry: Entry, states: Readonly<Record<string, PullState>>): boolean => openPulls(entry).some(({ url }) => states[url] === "merged" || states[url] === undefined);

/** The state type of each of `keys`, in one call when `ctx.source` has it, else one read each; `ctx` is the pool's context. A key the tracker does not know has none. */
async function stateTypesOf(ctx: PoolContext, keys: readonly string[]): Promise<StateTypes> {
  const { source } = ctx;
  if (source.stateTypes !== undefined) return source.stateTypes(keys);
  return new Map(await Promise.all(keys.map(async (key) => [key, (await source.read(key))?.statusType] as const)));
}
