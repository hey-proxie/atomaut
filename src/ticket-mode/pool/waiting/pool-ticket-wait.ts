// @ts-check
import { waitCycles } from "../../board-view/waits/wait-cycles.ts";
import type { WaitCycle } from "../../board-view/waits/wait-cycles.types.ts";
import { isClosedOrGone } from "../../pool-start/pool-drain.ts";
import type { Entry, WorkingNote } from "../../queue/queue-entries-and-outcomes.ts";
import { find } from "../../queue/queue-entries-and-outcomes.ts";
import { recordRelations, recordStoppedStates, requeueBehindBlocker, unlistedKeysDue } from "../../queue/waits/queue-blocker-wait.ts";
import type { BlockerWait, PullWait } from "../../queue/waits/queue-blocker-wait.types.ts";
import type { TicketWait, Wait } from "../../wait-on/index.types.ts";
import { waitKey } from "../../wait-on/wait-types.ts";
import type { Judged } from "../../wait-on/wait-verdict.types.ts";
import { judgedWait } from "../../wait-on/wait-watch.ts";
import type { PoolContext } from "../pool-context.types.ts";
import { forgetRun, log, runPlace, update } from "../pool-state.ts";
import { duePullWaits, releasePullWaits } from "./ended-pull-waits.ts";
import { expiredWaitsOf, releaseExpiredWait } from "./ended-ticket-waits.ts";
import type { BehindBlocker, BlockerRelease, PullGrounds, UnlistedRead, WaitSettlePlan } from "./pool-ticket-wait.types.ts";
import { isWaitCyclesDue, tellWaitCycles } from "./pool-wait-cycles.ts";
import { awaitedWords, blockInTracker } from "./wait-relations.ts";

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
 * One pass: end every queued wait whose deadline has passed (`ended-ticket-waits.ts`) or whose pull request was opened or merged (`ended-pull-waits.ts`, HEY-557), let go of every live run whose worker waits on a ticket not done, and, at once, every run in a wait cycle whose worker waits on another ticket of it, since a ticket on the board in the same cycle is not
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
  const pulls = duePullWaits(entries, now());
  const releases = blockerReleasesOf(context, entries, cycles);
  const reads = entries.map((entry) => ({ entry, keys: unlistedKeysDue(entry, now()) })).filter(({ keys }) => keys.length > 0);
  const hasNothingToSettle = [expired, pulls, releases, reads].every((due) => due.length === 0);
  if (hasNothingToSettle && !isWaitCyclesDue(context, cycles)) return null;
  return settleWaits(context, { expired, pulls, releases, cycles, reads });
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
 * End the expired waits and those a pull request ended, let the runs go, tell the chairman's session of the cycles, and read the unlisted tickets, in that order.
 * @param context the pool's context
 * @param plan the runs to let go, the wait cycles on the board, and the queued stopped runs with the tickets to read
 */
async function settleWaits(context: PoolContext, plan: WaitSettlePlan): Promise<void> {
  for (const wait of plan.expired) await releaseExpiredWait(context, wait);
  await releasePullWaits(context, plan.pulls);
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
 * (A11-272). Every ticket the wait names, not over, is what it is queued behind, and the wait's other events, its deadline and what had merged for its waits on pull requests are kept beside them. A wait whose deadline has passed lets nothing go (HEY-557): the worker is woken for it where it is.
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
  const pullWaits = pullWaitsOf(context, tickets, { judged, isInCycle: tickets.some((wait) => cycle?.has(wait.key) === true) });
  return pullWaits === null ? null : queuedWait(note, tickets, pullWaits);
}

/** The wait a run is queued behind: the tickets of `tickets`, the other events of its note's `waits` and its `until`, and `pullWaits` when it has any. PURE. */
function queuedWait({ waits = [], until }: WorkingNote, tickets: readonly TicketWait[], pullWaits: Readonly<Record<string, PullWait>>): BlockerWait {
  const others = waits.filter((wait) => !isTicketWait(wait));
  return { keys: tickets.map(({ key }) => key), others, ...(until !== undefined && { until }), ...(Object.keys(pullWaits).length > 0 && { pullWaits }) };
}

/**
 * The waits of `tickets` that end on a pull request, by key, each with what had merged at its first read (HEY-557). Null when one cannot be queued yet: no read has said what had merged. The run then stays where it is, and the card says
 * what could not be read. A run in a wait cycle does not wait for that read, which the queued run then makes, unless the tracker cannot say which pull requests a ticket links.
 * @param context the pool's context: its tracker source
 * @param tickets the ticket waits the run would be queued behind
 * @param given the latest reading and the cycle
 * @param given.judged the latest reading of the wait, or null when none has completed
 * @param given.isInCycle whether the wait names another ticket of the run's wait cycle
 */
function pullWaitsOf(context: PoolContext, tickets: readonly TicketWait[], { judged, isInCycle }: PullGrounds): Readonly<Record<string, PullWait>> | null {
  const waits = tickets.flatMap((wait): [string, PullWait][] => (wait.until === "done" ? [] : [[wait.key, { until: wait.until, ...baselineOf(judged, wait) }]]));
  const canReadQueued = isInCycle && context.source.pullStates !== undefined;
  const isQueueable = waits.every(([, { mergedBefore }]) => mergedBefore !== undefined || canReadQueued);
  return isQueueable ? Object.fromEntries(waits) : null;
}

/** What had merged when `wait` was first read, as the reading `judged` holds it; empty while it holds none. PURE. */
function baselineOf(judged: Judged | null, wait: TicketWait): Pick<PullWait, "mergedBefore"> {
  const reading = judged?.readings.find((each) => waitKey(each.wait) === waitKey(wait));
  return reading !== undefined && "mergedBefore" in reading && reading.mergedBefore !== undefined ? { mergedBefore: reading.mergedBefore } : {};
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
  log(`${key}: its worker waits on ${behind}, so its run was closed and queued behind ${behind}; it resumes its own session once ${awaitedWords(wait)}${deadline}`);
  return at;
}
