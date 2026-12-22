// @ts-check
/**
 * The tracker-upkeep source of the board's signals (A11-535). Each tracker refresh it counts the tickets the tracker holds against its plan's limit, every {@link COUNT_EVERY_MS}, and archives the closed tickets
 * nothing needs any more, every {@link ARCHIVE_EVERY_MS}, so a tracker on a plan with a limit (Linear's free plan, 250) keeps taking new tickets. Last, it writes a `tracker-full` signal for a tracker near or at its
 * limit, or one that refused a new ticket (`../board-signals/store.ts`), which `needs_attention` lists. A tracker that implements none of contract 1.11's upkeep is left alone and given no signal.
 *
 * A count that reaches the warning mark ({@link warnAt}) asks for an archive pass then, rather than in up to 6 hours, once until the count falls to {@link PRESSED_SHARE} of the limit (HEY-273). The same source holds the items of the runs that ended `checked`
 * (`../checked-runs/sweep.ts`), which each refresh writes first, for every tracker.
 *
 * A refused create reaches the signal at once, not at the next count: the write route calls {@link noteRefused}, and a ticket filed afterwards calls {@link noteFiled}.
 */
import type { ChecksFile } from "../after-merge/checks.ts";
import { afterMergeChecksPath, loadChecks } from "../after-merge/store.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import { isCheckedRunSignal } from "../checked-runs/detect.ts";
import { syncCheckedRuns } from "../checked-runs/sweep.ts";
import type { PoolContext } from "../pool-context.ts";
import { log, messageOf } from "../pool-state.ts";
import { unsettledKeys } from "../queue/queue-transitions.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { loadWatches, reliabilityWatchesPath } from "../reliability/store.ts";
import type { ClosedTicket, PullState, TicketSource } from "../source.ts";
import { type ArchiveWaits, archiveWaits, oldEnough, PRESSED_SHARE, shortestWait, toArchive } from "./archive-choice.ts";
import { limitSignals, warnAt } from "./limit.ts";
import { changeUpkeep, loadUpkeep, type MarkPass, type TrackerUpkeep } from "./state.ts";

/** How often the tracker's tickets are counted: a count costs one or two calls. */
export const COUNT_EVERY_MS = 15 * 60 * 1000;
/** How often closed tickets are archived: nothing is urgent once a tracker near its limit is reported. */
export const ARCHIVE_EVERY_MS = 6 * 60 * 60 * 1000;

/** Where a line of the upkeep is said: the board's log. */
type Say = (line: string) => void;

/** The boards whose upkeep is running now: a refresh that starts while the last one's upkeep is still archiving leaves it to finish, rather than count and archive a second time beside it. */
const running = new WeakSet<PoolContext>();

/**
 * Settle the `checked` runs of `ctx`'s board, then count, archive and write its tracker-upkeep signals, unless its upkeep is running already. A count or an archive pass that fails is said through `say`, the board's log unless a test replaces it, and
 * the signals are still written from what the record holds; each is tried again at the next refresh it is due.
 */
export async function syncTrackerUpkeep(ctx: PoolContext, say: Say = log): Promise<void> {
  if (running.has(ctx)) return;
  running.add(ctx);
  await refresh(ctx, say).finally(() => running.delete(ctx));
}

/** The `checked` runs of `ctx`'s board, whatever its tracker, then the upkeep of a tracker that has any; each failure is said through `say`, and neither stops the other. */
async function refresh(ctx: PoolContext, say: Say): Promise<void> {
  await syncCheckedRuns(ctx, say).catch((err: unknown) => say(`tracker upkeep: the checked runs could not be settled: ${messageOf(err)}`));
  if (keepsUp(ctx.source)) await upkeep(ctx, say);
}

/** Whether `source` implements any of contract 1.11's upkeep: a count, or the closed list with the archive. PURE. */
const keepsUp = (source: TicketSource): boolean => source.activeTicketCount !== undefined || archives(source);

/** Whether `source` can list its closed tickets and archive one. PURE. */
const archives = (source: TicketSource): boolean => source.closedTickets !== undefined && source.archive !== undefined;

/** The count and the archive pass of `ctx`'s board that are due, each failure said through `say`, then its signals written. */
async function upkeep(ctx: PoolContext, say: Say): Promise<void> {
  const { source, settings: { stateDir }, now } = ctx;
  const before = loadUpkeep(stateDir);
  if (source.activeTicketCount !== undefined && isDue(before.countedAt, COUNT_EVERY_MS, now())) {
    await countTickets(source, stateDir, now()).catch((err: unknown) => say(`tracker upkeep: could not count the tracker's tickets: ${messageOf(err)}`));
  }
  const counted = loadUpkeep(stateDir);
  if (archives(source) && isPassDue(counted, now())) {
    await archivePass(ctx, say).catch((err: unknown) => say(`tracker upkeep: the archive pass could not read what it needs: ${messageOf(err)}`));
  }
  writeSignals(stateDir, loadUpkeep(stateDir));
}

/** Whether an archive pass is due at `now`: the record's `markPass` asks for one, or {@link ARCHIVE_EVERY_MS} have passed since `archivedAt`, the last. PURE. */
const isPassDue = ({ markPass, archivedAt }: TrackerUpkeep, now: number): boolean => markPass === "due" || isDue(archivedAt, ARCHIVE_EVERY_MS, now);

/** Whether the time `last` (ms, or null for never) is `every` or more before `now`. PURE. */
const isDue = (last: number | null, every: number, now: number): boolean => last === null || now - last >= every;

/**
 * Record the count `source` answers, asked for at `at`, in `stateDir`, and drop a refusal of a new ticket once the count is below the limit. A refusal recorded while the count was being read is newer than the count, and
 * is kept.
 */
async function countTickets(source: TicketSource, stateDir: string, at: number): Promise<void> {
  const { active, limit } = await source.activeTicketCount!();
  const roomNow = limit === null || active < limit;
  changeUpkeep(stateDir, ({ refused, ...kept }) => {
    const keep = refused !== undefined && (!roomNow || refused.at > at);
    const { markPass, ...rest } = kept;
    const mark = markAfter(markPass, active, limit);
    return { ...rest, countedAt: at, active, limit, ...(keep ? { refused } : {}), ...(mark === undefined ? {} : { markPass: mark }) };
  });
}

/**
 * Where the mark's archive pass stands after a count of `active` against `limit`, from where it stood (`before`): asked for when the count first reaches the warning mark, left alone while the count stays above {@link PRESSED_SHARE} of the limit,
 * and dropped at or below it, so the next reach asks again. A tracker with no limit has none. PURE.
 */
function markAfter(before: MarkPass | undefined, active: number, limit: number | null): MarkPass | undefined {
  if (limit === null || active <= PRESSED_SHARE * limit) return undefined;
  return before ?? (active >= warnAt(limit) ? "due" : undefined);
}

/**
 * One archive pass of `ctx`'s board: the closed tickets old enough by the waits the last count puts in force ({@link archiveWaits}), then {@link toArchive}'s choice of them archived one at a time, each said through `say`,
 * and last one line with the pass's count. A source that cannot tell its tickets' pull requests archives nothing, since an open one would not be seen. The pass is recorded as run, whatever it archived.
 */
async function archivePass(ctx: PoolContext, say: Say): Promise<void> {
  const { source, settings: { stateDir }, now } = ctx;
  const at = now();
  const count = loadUpkeep(stateDir);
  const waits = archiveWaits(count);
  const closed = oldEnough(await source.closedTickets!(at - shortestWait(waits)), at, waits);
  changeUpkeep(stateDir, (record) => ({ ...record, archivedAt: at, ...(record.markPass === "due" ? { markPass: "done" as const } : {}) }));
  if (source.pullStates === undefined) return sayUnchecked(closed, say);
  const archived = closed.length === 0 ? 0 : await archiveEach(ctx, await chosen(ctx, { closed, at, waits }), say);
  say(passLine({ archived, old: closed.length, count, waits }));
}

/** Say through `say` that the `closed` tickets old enough were not archived, when there are any: the tracker cannot say whether their pull requests are open. */
function sayUnchecked(closed: readonly ClosedTicket[], say: Say): void {
  if (closed.length > 0) say(`tracker upkeep: ${closed.length} closed tickets were not archived: the tracker cannot say whether their pull requests are open`);
}

/**
 * The pass's line: how many (`archived`) of the `old` closed tickets old enough it archived, and the tracker's last `count` (its `active` and `limit`) with the `waits` it put in force. PURE.
 */
function passLine({ archived, old, count: { active, limit }, waits }: Readonly<{ archived: number; old: number; count: Pick<TrackerUpkeep, "active" | "limit">; waits: ArchiveWaits }>): string {
  const counted = active === null || limit === null ? "the tracker has not been counted" : `the tracker held ${active} of ${limit}`;
  const wait = waits.pressed ? "canceled tickets wait 1 day and done ones 2" : "closed tickets wait 7 days";
  return `tracker upkeep: archive pass archived ${archived} of ${old} closed tickets old enough; ${counted}, so ${wait}`;
}

/** The closed tickets of a pass: those old enough, when the pass ran (`at`), and the `waits` in force. */
type OldEnough = Readonly<{ closed: readonly ClosedTicket[]; at: number; waits: ArchiveWaits }>;

/** The tickets chosen to archive, oldest first, and the After-merge checks they were chosen by. */
type Chosen = Readonly<{ tickets: readonly ClosedTicket[]; checks: ChecksFile }>;

/** The tickets of the `closed` old enough that `ctx`'s board archives at `at` under `waits`, with the After-merge checks they were chosen by: their pull requests are read from the tracker, and the rest from the board's own files. */
async function chosen(ctx: PoolContext, { closed, at, waits }: OldEnough): Promise<Chosen> {
  const { source, settings: { stateDir }, store } = ctx;
  const openPulls = openPullKeys(await source.pullStates!(closed.map(({ key }) => key)));
  const checks = loadChecks(afterMergeChecksPath(stateDir));
  const kept = new Set([...unsettledOnBoard(store.get()), ...watchedKeys(stateDir)]);
  return { tickets: toArchive(closed, { openPulls, kept, checks, waits }, at), checks };
}

/** The keys of `pulls` (each key's pull requests by address) with a pull request still open. PURE. */
const openPullKeys = (pulls: ReadonlyMap<string, Readonly<Record<string, PullState>>>): Set<string> =>
  new Set([...pulls].filter(([, states]) => Object.values(states).includes("open")).map(([key]) => key));

/** The keys of `queue`'s runs that are not settled: every run not finished, and each finished one neither the tracker nor its pull requests have settled. PURE. */
export function unsettledOnBoard(queue: Queue): Set<string> {
  return new Set([...queue.entries.filter(({ phase }) => phase !== "finished").map(({ ticket }) => ticket.key), ...unsettledKeys(queue)]);
}

/** The keys of `stateDir`'s board-reliability watches (A11-366) that have not held yet: a watch may still reopen its ticket, which the board does not do to an archived one. */
function watchedKeys(stateDir: string): string[] {
  return Object.values(loadWatches(reliabilityWatchesPath(stateDir)).watches).filter(({ state }) => state !== "held").map(({ key }) => key);
}

/** Archive each of `tickets` through `ctx`'s tracker, in order, saying each through `say` with whether `checks` held its After-merge checks. A refused archive ends the pass; the next pass tries it again. Answers how many the tracker archived. */
async function archiveEach(ctx: PoolContext, { tickets, checks }: Chosen, say: Say): Promise<number> {
  let archived = 0;
  for (const ticket of tickets) {
    if (!(await archiveOne(ctx.source, { ticket, checks }, say))) break;
    archived += 1;
  }
  return archived;
}

/** Archive `ticket` through `source`, and say through `say` that it was, with whether `checks` held its After-merge checks, or that the tracker refused. Answers whether it was archived. */
async function archiveOne(source: TicketSource, { ticket, checks }: Readonly<{ ticket: ClosedTicket; checks: ChecksFile }>, say: Say): Promise<boolean> {
  const refused = await source.archive!(ticket.key).then(() => null, (err: unknown) => messageOf(err));
  say(refused === null ? archivedLine(ticket, checks) : `tracker upkeep: the tracker did not archive ${ticket.key}, so this pass stops: ${refused}`);
  return refused === null;
}

/** The log's line for the archived `ticket`: its key, the day it closed, and whether `checks` held any of its After-merge checks. PURE. */
function archivedLine(ticket: ClosedTicket, checks: ChecksFile): string {
  const checked = Object.values(checks.checks).some((check) => check.key === ticket.key) ? "its After-merge checks passed" : "it has no After-merge checks";
  return `archived ${ticket.key}: closed ${new Date(ticket.closedAt).toISOString().slice(0, 10)}, ${checked}`;
}

/**
 * Record in `stateDir` the tracker's refusal of a new ticket, `message`, at `at`, and write the signal at once, so `needs_attention` lists it before the next count. Answers null once it is written, else the sentence
 * that says why it is not, which the write route adds to its answer: the answer is still the tracker's.
 */
export function noteRefused(stateDir: string, message: string, at: number): string | null {
  return recorded(() => writeSignals(stateDir, changeUpkeep(stateDir, (record) => ({ ...record, refused: { at, message } }))));
}

/** Drop the refusal recorded in `stateDir` now that the tracker filed a ticket, and write the signals again; nothing is written when there was none. Answers as {@link noteRefused} does. */
export function noteFiled(stateDir: string): string | null {
  return recorded(() => {
    const { refused, ...after } = loadUpkeep(stateDir);
    if (refused !== undefined) writeSignals(stateDir, changeUpkeep(stateDir, () => after));
  });
}

/** Run `write`, and answer null when it ended, else the sentence that the record of the tracker's plan limit could not be written, with why. */
function recorded(write: () => void): string | null {
  try {
    write();
    return null;
  } catch (err) {
    return `the board could not record it in tracker-upkeep.json: ${messageOf(err)}`;
  }
}

/** Write `stateDir`'s tracker-upkeep signals from its record `record`. */
function writeSignals(stateDir: string, record: TrackerUpkeep): void {
  setSignals(stateDir, "tracker-upkeep", [...limitSignals(record), ...loadSignals(stateDir).filter(isCheckedRunSignal)]);
}
