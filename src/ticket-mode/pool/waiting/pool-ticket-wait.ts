// @ts-check
import { attemptAsync } from "../../../lib/attempt.ts";
import type { Blocker } from "../../../plugins/contracts/tracker-records.types.ts";
import { waitCycles } from "../../board-view/wait-cycles.ts";
import type { WaitCycle } from "../../board-view/wait-cycles.types.ts";
import { isClosedOrGone } from "../../pool-start/pool-drain.ts";
import { isSameKey, recordRelations, recordStoppedStates, requeueBehindBlocker, unlistedKeysDue } from "../../queue/queue-blocker-wait.ts";
import type { BlockerWait } from "../../queue/queue-blocker-wait.types.ts";
import type { Entry, WorkingNote } from "../../queue/queue-entries-and-outcomes.ts";
import { find } from "../../queue/queue-entries-and-outcomes.ts";
import type { TicketWait, Wait } from "../../wait-on/index.types.ts";
import { waitKey } from "../../wait-on/wait-types.ts";
import { judgedWait } from "../../wait-on/wait-watch.ts";
import type { PoolContext } from "../pool-context.types.ts";
import { forgetRun, log, messageOf, runPlace, update } from "../pool-state.ts";
import { expiredWaitsOf, releaseExpiredWait } from "./ended-ticket-waits.ts";
import type { BehindBlocker, BlockedTicket, BlockerRelease, UnlistedRead, WaitRelation, WaitSettlePlan } from "./pool-ticket-wait.types.ts";
import { isWaitCyclesDue, tellWaitCycles } from "./pool-wait-cycles.ts";

const isTicketWait = (wait: Wait): wait is TicketWait => wait.kind === "ticket";

/**
 * Whether a run is running, and its own: a batch's run is shared by its tickets.
 * @param entry the queue entry of the run
 */
const isParkedAlone = (entry: Entry): boolean => entry.phase === "running" && entry.batch === undefined;

/**
 * Whether a note is a wait its idle worker sits in, and has not been woken from.
 * @param note the run's latest working note
 */
const isInUnwokenWait = (note: WorkingNote): boolean => note.waiting === true && note.woke === undefined;

/**
 * Whether the deadline the worker wrote has passed.
 * @param note the run's latest working note
 * @param now the time, in ms
 */
const isPast = (note: WorkingNote, now: number): boolean => note.until !== undefined && now >= note.until;

/**
 * Whether a note is a wait its idle worker sits in, not woken from it, with its deadline still ahead.
 * @param note the run's latest working note
 * @param now the time, in ms
 */
const isOpenWait = (note: WorkingNote, now: number): boolean => isInUnwokenWait(note) && !isPast(note, now);

/**
 * One pass: end every queued wait whose deadline has passed (`ended-ticket-waits.ts`, HEY-557), let go of every live run whose worker waits on a ticket not done, and, at once, every run in a wait cycle whose worker waits on another ticket of it, since a ticket on the board in the same cycle is not
 * done (A11-272); then tell the chairman's session of the cycles found (`pool-wait-cycles.ts`), and read the tickets queued stopped runs wait on that the tracker does not list. Null when none of it is due, so a tick
 * with nothing to do here awaits nothing, and its slots are filled in the same turn as before.
 * A run left running holds its slot and its files for the whole wait, and a ticket that needs those files waits behind it.
 * @param context the pool's context: its clock, queue store and tracker source
 */
export function releaseTicketWaits(context: PoolContext): Promise<void> | null {
  const { now, store } = context;
  const entries = store.get().entries;
  const cycles = waitCycles(entries);
  const expired = expiredWaitsOf(entries, now());
  const releases = blockerReleasesOf(context, entries, cycles);
  const reads = entries.map((entry) => ({ entry, keys: unlistedKeysDue(entry, now()) })).filter(({ keys }) => keys.length > 0);
  const hasNothingToSettle = [expired, releases, reads].every((due) => due.length === 0);
  if (hasNothingToSettle && !isWaitCyclesDue(context, cycles)) return null;
  return settleWaits(context, { expired, releases, cycles, reads });
}

/**
 * The runs whose workers wait on tickets not done, each with the wait it was found in and its wait cycle's other tickets.
 * @param context the pool's context
 * @param entries the queue's entries
 * @param cycles the wait cycles on the board
 */
function blockerReleasesOf(context: PoolContext, entries: readonly Entry[], cycles: readonly WaitCycle[]): BlockerRelease[] {
  return entries.flatMap((entry) => {
    const cycle = cycleMates(cycles, entry.ticket.key);
    const wait = blockerWaitOf(context, entry, cycle);
    return wait === null ? [] : { entry, wait, cycle };
  });
}

/**
 * End the expired waits, let the runs go, tell the chairman's session of the cycles, and read the unlisted tickets, in that order.
 * @param context the pool's context
 * @param plan the runs to let go, the wait cycles on the board, and the queued stopped runs with the tickets to read
 */
async function settleWaits(context: PoolContext, plan: WaitSettlePlan): Promise<void> {
  for (const wait of plan.expired) await releaseExpiredWait(context, wait);
  const released = new Set<string>();
  for (const run of plan.releases) if (await wasReleased(context, run)) released.add(run.entry.ticket.key);
  await tellWaitCycles(context, plan.cycles, { released, unfinished: new Set(plan.releases.map(({ entry }) => entry.ticket.key).filter((key) => !released.has(key))) });
  await readUnlisted(context, plan.reads);
}

/**
 * Read where each ticket a queued stopped run waits on stands, when the tracker's blockers, once read, do not list it: the hold lets go of it once it is completed, canceled or a duplicate (`waitsOn`, A11-497). At most once a minute per
 * run, and not once its wait has ended. A refused read changes nothing, and the next tick asks again.
 * @param context the pool's context: its clock and tracker source
 * @param due the queued stopped runs, each with the tickets it waits on that the tracker does not list
 */
async function readUnlisted(context: PoolContext, due: readonly UnlistedRead[]): Promise<void> {
  const { now, source } = context;
  if (source.stateTypes === undefined) return;
  for (const { entry, keys } of due) {
    try {
      const states = await source.stateTypes(keys);
      update(context, (queue) => recordStoppedStates(queue, entry.ticket.key, { states, now: now() }));
    } catch {
      // the tracker could not be asked: the next tick asks again
    }
  }
}

/**
 * The other tickets of the wait cycle a ticket is in, or undefined when it is in none: the tickets its wait may name for the board to let it go before it has read the wait.
 * @param cycles the wait cycles on the board
 * @param key the ticket whose cycle mates are wanted
 */
function cycleMates(cycles: readonly WaitCycle[], key: string): ReadonlySet<string> | undefined {
  const cycle = cycles.find(({ keys }) => keys.includes(key));
  return cycle === undefined ? undefined : new Set(cycle.keys.filter((member) => member !== key));
}

/**
 * What lets a live run go, or null when nothing does: its worker is idle in a declared wait it has not been woken from, and the wait is not over. The wait's latest reading is still pending and found some ticket of
 * it, other than the run's own, not done; or, with no reading yet, the run is in a wait cycle (`cycle` holds the tickets of the cycle) and the wait names another ticket of it, which is on the board and so not done
 * (A11-272). Every ticket the wait names, not done, is what it is queued behind, and the wait's other events and its deadline are kept beside them. A wait whose deadline has passed lets nothing go (HEY-557): the worker is woken for it where it is.
 * @param context the pool's context
 * @param entry the run's queue entry
 * @param cycle the other tickets of the run's wait cycle, when it is in one
 */
function blockerWaitOf(context: PoolContext, entry: Entry, cycle?: ReadonlySet<string>): BlockerWait | null {
  const note = entry.working;
  if (!isParkedAlone(entry) || note?.waits === undefined || !isOpenWait(note, context.now())) return null;
  const judged = judgedWait(context.waitPolls, runPlace(context, entry).name, note);
  const isReadingPending = judged !== null && judged.verdict.outcome === "pending";
  const ended = new Set((judged?.verdict.ended ?? []).map(waitKey));
  const tickets = note.waits.filter(isTicketWait).filter((wait) => wait.key !== entry.ticket.key && !ended.has(waitKey(wait)));
  const grounded = isReadingPending || (judged === null && tickets.some((wait) => cycle?.has(wait.key) === true));
  if (!grounded || tickets.length === 0) return null;
  return { keys: tickets.map(({ key }) => key), others: note.waits.filter((wait) => !isTicketWait(wait)), ...(note.until !== undefined && { until: note.until }) };
}

/**
 * Let one run go: its workspace is closed, it is queued behind the tickets its wait names with its agent's session, and the tracker is told they block it. A run whose worker moved on meanwhile (a newer note,
 * or a wake) is left alone, and so is one whose workspace would not close: the next tick tries again, and nothing is queued beside a live agent. True when the run was queued.
 * The workspace close is asked without holding the loop, so a run that ended or was stopped meanwhile is not queued behind its blockers.
 * The relation is written only once the run is queued (HEY-557): written before, a second try after a workspace that would not close would find the board's own relation and take it for a person's.
 * @param context the pool's context
 * @param run the run to let go
 * @param run.entry the run's queue entry
 * @param run.wait the wait the run's worker was found in, with the tickets it names
 * @param run.cycle the other tickets of the run's wait cycle, when it is in one
 */
async function wasReleased(context: PoolContext, run: BlockerRelease): Promise<boolean> {
  const key = run.entry.ticket.key;
  const current = find(context.store.get(), key);
  const wait = current === undefined || current.working?.at !== run.entry.working?.at ? null : blockerWaitOf(context, current, run.cycle);
  if (current === undefined || wait === null) return false;
  const behind = wait.keys.join(", ");
  if (!await isClosedOrGone(context, current, `to queue it behind ${behind}`) || (find(context.store.get(), key)?.phase !== "running")) return false;
  const at = queueBehind(context, { key, current, wait });
  const recorded = await blockInTracker(context, { key, keys: wait.keys, listed: current.blockers });
  update(context, (queue) => recordRelations(queue, key, { at, recorded }));
  return true;
}

/**
 * Forget the run's live state and queue it behind the tickets its wait named, with its agent's session. Answers when the stop was recorded.
 * @param context the pool's context
 * @param run the run to queue
 * @param run.key the run's ticket key
 * @param run.current the run's current queue entry
 * @param run.wait the wait it is queued behind
 */
function queueBehind(context: PoolContext, run: BehindBlocker): number {
  const { key, current, wait } = run;
  const { claudeSessions, now } = context;
  const behind = wait.keys.join(", ");
  const session = current.workspace === undefined ? undefined : claudeSessions.get(current.workspace);
  forgetRun(context, runPlace(context, current).name);
  const at = now();
  update(context, (queue) => requeueBehindBlocker(queue, key, { ...wait, session, recorded: [], now: at }));
  const deadline = wait.until === undefined ? "" : `, or ${new Date(wait.until).toISOString()} passes`;
  log(`${key}: its worker waits on ${behind}, so its run was closed and queued behind ${behind}; it resumes its own session once ${wait.keys.length === 1 ? "that ticket is" : "those tickets are"} done${deadline}`);
  return at;
}

/** The tickets of `keys` that the blockers `listed` did not name before the board recorded them (HEY-248): the relation is the board's own. PURE. */
const relationsMadeBy = (keys: readonly string[], listed: readonly Blocker[] | undefined): string[] => keys.filter((waited) => (listed ?? []).every((blocker) => !isSameKey(blocker.key, waited)));

/**
 * Record in the tracker that each of `keys` blocks ticket `key`, and answer those whose relation the board made itself (HEY-557). A tracker that has `link` says so for each. One without it takes them all at once, and the ones `listed` did not name are the board's.
 * @param context the pool's context
 * @param blocked the ticket that is blocked
 * @param blocked.key its key
 * @param blocked.keys the tickets that block it
 * @param blocked.listed its blockers as last read before the stop
 */
async function blockInTracker(context: PoolContext, { key, keys, listed }: BlockedTicket): Promise<string[]> {
  if (context.source.link === undefined) return blockAtOnce(context, { key, keys, listed });
  const before = await blockersNow(context, key);
  const made: string[] = [];
  for (const blocker of keys) if (await isMadeByBoard(context, { blocker, waiter: key }, before)) made.push(blocker);
  return made;
}

/**
 * {@link blockInTracker} for a tracker with no `link`: it takes them all at once, and after a refusal only those it lists all the same are claimed.
 * @param context the pool's context
 * @param blocked the ticket that is blocked
 * @param blocked.key its key
 * @param blocked.keys the tickets that block it
 * @param blocked.listed its blockers as last read before the stop
 */
async function blockAtOnce(context: PoolContext, { key, keys, listed }: BlockedTicket): Promise<string[]> {
  const unlisted = relationsMadeBy(keys, listed);
  if (await addBlockers(context, key, keys)) return unlisted;
  const written = await blockersNow(context, key);
  return written === null ? [] : unlisted.filter((blocker) => relationsMadeBy([blocker], written).length === 0);
}

/** The blockers the tracker of `context` lists for `key` now, or null when it cannot say. */
async function blockersNow(context: PoolContext, key: string): Promise<readonly Blocker[] | null> {
  const { source } = context;
  const read = await attemptAsync(async () => (await source.blockers?.([key])) ?? null);
  return read.ok && read.value !== null ? (read.value.get(key) ?? []) : null;
}

/**
 * Relate the two in the tracker, and whether that made a relation that was not there. A `link` that throws may still have written it: it is the board's when `before`, read just ahead of it, did not list it, and nothing is claimed when that read failed too, so a person's relation is never removed for the board's.
 * @param context the pool's context
 * @param relation the two tickets
 * @param relation.blocker the ticket that blocks
 * @param relation.waiter the ticket it blocks
 * @param before the waiter's blockers as read before the call, or null when they could not be read
 */
async function isMadeByBoard(context: PoolContext, { blocker, waiter }: WaitRelation, before: readonly Blocker[] | null): Promise<boolean> {
  const { source } = context;
  const linked = await attemptAsync(() => source.link?.(blocker, waiter, "blocks"));
  if (linked.ok) return linked.value?.added === true;
  logRefusal(waiter, blocker, linked.error);
  return before !== null && relationsMadeBy([blocker], before).length > 0;
}

/** Say that the tracker refused, with `error`, to record that `named` blocks `key`: the stop's own record holds the run all the same. */
function logRefusal(key: string, named: string, error: unknown): void {
  log(`${key}: the tracker refused to record that ${named} blocks it (${messageOf(error)}), so the board alone holds it behind ${named}`);
}

/**
 * Record in the tracker that each of `keys` blocks ticket `key`. A tracker that cannot, or refuses, is said in the log: the stop's own record holds the run behind them all the same.
 * @param context the pool's context
 * @param key the ticket that is blocked
 * @param keys the tickets that block it
 * @returns false when the tracker refused, so some of them may not be written
 */
async function addBlockers(context: PoolContext, key: string, keys: readonly string[]): Promise<boolean> {
  const { source } = context;
  const named = keys.join(", ");
  if (source.addBlockers === undefined) {
    log(`${key}: this tracker cannot record that ${named} blocks it, so the board alone holds it behind ${named}`);
    return false;
  }
  const recorded = await attemptAsync(() => source.addBlockers?.(key, keys));
  if (!recorded.ok) logRefusal(key, named, recorded.error);
  return recorded.ok;
}
