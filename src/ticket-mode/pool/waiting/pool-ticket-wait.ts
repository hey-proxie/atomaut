// @ts-check
import { forgetRun, log, messageOf, runPlace, update } from "../pool-state.ts";
import { find } from "../../queue/queue-entries-and-outcomes.ts";
import type { Entry, WorkingNote } from "../../queue/queue-entries-and-outcomes.ts";
import { recordStoppedStates, requeueBehindBlocker, unlistedKeysDue, isSameKey } from "../../queue/queue-blocker-wait.ts";
import { judgedWait } from "../../wait-on/wait-watch.ts";
import { waitCycles } from "../../board-view/wait-cycles.ts";
import type { WaitCycle } from "../../board-view/wait-cycles.types.ts";
import { tellWaitCycles, isWaitCyclesDue } from "./pool-wait-cycles.ts";
import { waitKey } from "../../wait-on/wait-types.ts";
import type { PoolContext } from "../pool-context.types.ts";
import type { Blocker } from "../../ticket-source/source.ts";
import { attemptAsync } from "../../../lib/attempt.ts";
import { isClosedOrGone } from "../../pool-start/pool-drain.ts";
import type { BlockerWait } from "../../queue/queue-blocker-wait.types.ts";
import type { BehindBlocker, BlockerRelease, UnlistedRead, WaitSettlePlan } from "./pool-ticket-wait.types.ts";
import type { TicketWait, Wait } from "../../wait-on/index.types.ts";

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
 * One pass: let go of every live run whose worker waits on a ticket not done, and, at once, every run in a wait cycle whose worker waits on another ticket of it, since a ticket on the board in the same cycle is not
 * done (A11-272); then tell the chairman's session of the cycles found (`pool-wait-cycles.ts`), and read the tickets queued stopped runs wait on that the tracker does not list. Null when none of it is due, so a tick
 * with nothing to do here awaits nothing, and its slots are filled in the same turn as before.
 * A run left running holds its slot and its files for the whole wait, and a ticket that needs those files waits behind it.
 * @param context the pool's context: its clock, queue store and tracker source
 */
export function releaseTicketWaits(context: PoolContext): Promise<void> | null {
  const { now, store } = context;
  const entries = store.get().entries;
  const cycles = waitCycles(entries);
  const releases = blockerReleasesOf(context, entries, cycles);
  const reads = entries.map((entry) => ({ entry, keys: unlistedKeysDue(entry, now()) })).filter(({ keys }) => keys.length > 0);
  if (releases.length === 0 && reads.length === 0 && !isWaitCyclesDue(context, cycles)) return null;
  return settleWaits(context, { releases, cycles, reads });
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
 * Let the runs go, tell the chairman's session of the cycles, and read the unlisted tickets, in that order.
 * @param context the pool's context
 * @param plan the runs to let go, the wait cycles on the board, and the queued stopped runs with the tickets to read
 */
async function settleWaits(context: PoolContext, plan: WaitSettlePlan): Promise<void> {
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
      // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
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
 * (A11-272). Every ticket the wait names, not done, is what it is queued behind, and the wait's other events are kept beside them.
 * @param context the pool's context
 * @param entry the run's queue entry
 * @param cycle the other tickets of the run's wait cycle, when it is in one
 */
function blockerWaitOf(context: PoolContext, entry: Entry, cycle?: ReadonlySet<string>): BlockerWait | null {
  const note = entry.working;
  if (!isParkedAlone(entry) || note?.waits === undefined || !isInUnwokenWait(note)) return null;
  const judged = judgedWait(context.waitPolls, runPlace(context, entry).name, note);
  const isReadingPending = judged !== null && judged.verdict.outcome === "pending";
  const ended = new Set((judged?.verdict.ended ?? []).map(waitKey));
  const tickets = note.waits.filter(isTicketWait).filter((wait) => wait.key !== entry.ticket.key && !ended.has(waitKey(wait)));
  const grounded = isReadingPending || (judged === null && tickets.some((wait) => cycle?.has(wait.key) === true));
  if (!grounded) return null;
  return tickets.length === 0 ? null : { keys: tickets.map(({ key }) => key), others: note.waits.filter((wait) => !isTicketWait(wait)) };
}

/**
 * Let one run go: the tracker is told its tickets block it, its workspace is closed, and it is queued behind them with its agent's session. A run whose worker moved on while the tracker answered (a newer note,
 * or a wake) is left alone, and so is one whose workspace would not close: the next tick tries again, and nothing is queued beside a live agent. True when the run was queued.
 * The workspace close is asked without holding the loop, so a run that ended or was stopped meanwhile is not queued behind its blockers.
 * @param context the pool's context
 * @param run the run to let go
 * @param run.entry the run's queue entry
 * @param run.wait the wait the run's worker was found in, with the tickets it names
 * @param run.cycle the other tickets of the run's wait cycle, when it is in one
 */
async function wasReleased(context: PoolContext, run: BlockerRelease): Promise<boolean> {
  const key = run.entry.ticket.key;
  await addBlockers(context, key, run.wait.keys);
  const current = find(context.store.get(), key);
  const wait = current === undefined || current.working?.at !== run.entry.working?.at ? null : blockerWaitOf(context, current, run.cycle);
  if (current === undefined || wait === null) return false;
  const behind = wait.keys.join(", ");
  if (!await isClosedOrGone(context, current, `to queue it behind ${behind}`) || (find(context.store.get(), key)?.phase !== "running")) return false;
  queueBehind(context, { key, current, wait });
  return true;
}

/**
 * Forget the run's live state and queue it behind the tickets its wait named, with its agent's session.
 * @param context the pool's context
 * @param run the run to queue
 * @param run.key the run's ticket key
 * @param run.current the run's current queue entry
 * @param run.wait the wait it is queued behind
 */
function queueBehind(context: PoolContext, run: BehindBlocker): void {
  const { key, current, wait } = run;
  const { claudeSessions, now } = context;
  const behind = wait.keys.join(", ");
  const session = current.workspace === undefined ? undefined : claudeSessions.get(current.workspace);
  forgetRun(context, runPlace(context, current).name);
  const recorded = relationsMadeBy(wait.keys, current.blockers);
  update(context, (queue) => requeueBehindBlocker(queue, key, { ...wait, session, recorded, now: now() }));
  log(`${key}: its worker waits on ${behind}, so its run was closed and queued behind ${behind}; it resumes its own session once ${wait.keys.length === 1 ? "that ticket is" : "those tickets are"} done`);
}

/** The tickets of `keys` that the blockers `listed` did not name before the board recorded them (HEY-248): the relation is the board's own, which a person's decision on the ticket ends the wait for. PURE. */
const relationsMadeBy = (keys: readonly string[], listed: readonly Blocker[] | undefined): string[] => keys.filter((waited) => (listed ?? []).every((blocker) => !isSameKey(blocker.key, waited)));

/**
 * Record in the tracker that each of `keys` blocks ticket `key`. A tracker that cannot, or refuses, is said in the log: the stop's own record holds the run behind them all the same.
 * @param context the pool's context
 * @param key the ticket that is blocked
 * @param keys the tickets that block it
 */
async function addBlockers(context: PoolContext, key: string, keys: readonly string[]): Promise<void> {
  const { source } = context;
  const named = keys.join(", ");
  if (source.addBlockers === undefined) return log(`${key}: this tracker cannot record that ${named} blocks it, so the board alone holds it behind ${named}`);
  const recorded = await attemptAsync(() => source.addBlockers?.(key, keys));
  if (!recorded.ok) log(`${key}: the tracker refused to record that ${named} blocks it (${messageOf(recorded.error)}), so the board alone holds it behind ${named}`);
}
