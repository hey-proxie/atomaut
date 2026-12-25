// @ts-check
/**
 * The tracker-upkeep source of the board's signals (A11-535). Each tracker refresh it counts the tickets the tracker holds against its plan's limit, every {@link COUNT_EVERY_MS}, and archives the closed tickets
 * nothing needs any more, every {@link ARCHIVE_EVERY_MS}, so a tracker on a plan with a limit (Linear's free plan, 250) keeps taking new tickets. Last, it writes a `tracker-full` signal for a tracker near or at its
 * limit, or one that refused a new ticket (`../board-signals/store.ts`), which `needs_attention` lists. A tracker that implements none of contract 1.11's upkeep is left alone and given no signal.
 *
 * A count that reaches the warning mark ({@link warnAt}) asks for an archive pass then, rather than in up to 6 hours (HEY-273), and every later count asks again until one reads {@link PRESSED_SHARE} of the limit or less, as long as
 * the last pass archived something; one that archived nothing is repeated {@link EMPTY_PASS_WAIT_MS} later (HEY-293). A ticket filed or archived moves the recorded count at once, so the filing room (`filing-room.ts`) is right between two counts. The same source holds the items of the runs that ended `checked`
 * (`../checked-runs/sweep.ts`), which each refresh writes first, for every tracker.
 *
 * A refused create reaches the signal at once, not at the next count: the write route calls {@link noteRefused}. Every ticket filed calls {@link noteFiled}.
 */
import type { ChecksFile } from "../after-merge/checks.ts";
import { afterMergeChecksPath, loadChecks } from "../after-merge/store.ts";
import { WINDOW_MS } from "../board-filing/ledger.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import { isCheckedRunSignal } from "../checked-runs/detect.ts";
import { syncCheckedRuns } from "../checked-runs/sweep.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { unsettledKeys } from "../queue/queue-transitions.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { loadWatches, reliabilityWatchesPath } from "../reliability/store.ts";
import type { ActiveCount, ClosedTicket, PullState, TicketSource } from "../ticket-source/source.ts";
import { type ArchiveWaits, archiveWaits, oldEnough, PRESSED_SHARE, shortestWait, toArchive } from "./archive-choice.ts";
import { limitSignals, warnAt } from "./limit.ts";
import { changeUpkeep, loadUpkeep, type MarkPass, type Split, type TrackerUpkeep } from "./state.ts";

/** How often the tracker's tickets are counted: a count costs one or two calls. */
export const COUNT_EVERY_MS = 15 * 60 * 1000;
/** How often closed tickets are archived: nothing is urgent once a tracker near its limit is reported. */
export const ARCHIVE_EVERY_MS = 6 * 60 * 60 * 1000;
/** How long after a pass of a marked tracker that archived nothing the next one is asked for: a tracker full of open tickets is not read at every count. */
export const EMPTY_PASS_WAIT_MS = 60 * 60 * 1000;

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
 * Record the count `source` answers, asked for at `at`, in `stateDir`, and drop a refusal of a new ticket once the count is below the limit. A refusal, a filing and a queued request recorded while the count was being read may
 * be newer than the count, and are kept: counting one twice holds one place more until the next count, losing it would file into the reserve.
 */
async function countTickets(source: TicketSource, stateDir: string, at: number): Promise<void> {
  const before = loadUpkeep(stateDir);
  const count = await source.activeTicketCount!();
  changeUpkeep(stateDir, (record) => countedRecord(record, { before, count, at }));
}

/** A count: what the tracker answered, when it was asked for, and the record `before` the answer was awaited. */
type Count = Readonly<{ before: TrackerUpkeep; count: ActiveCount; at: number }>;

/** `record` with the count `read` in it. PURE. */
function countedRecord(record: TrackerUpkeep, read: Count): TrackerUpkeep {
  const { refused, markPass, split, ...kept } = record;
  const { before, count: { active, limit }, at } = read;
  const since = recordedSince(before, record);
  const keep = refused !== undefined && ((limit !== null && active >= limit) || refused.at > at);
  const mark = markAfter({ ...kept, markPass }, { active, limit }, at);
  const pressed = archiveWaits({ active, limit }).pressed;
  return { ...kept, countedAt: at, active: active + since.filed, limit, queued: since.queued === 0 ? undefined : since.queued, ...(keep ? { refused } : {}), ...(mark === undefined ? {} : { markPass: mark }), ...(split === undefined || !pressed ? {} : { split }) };
}

/** How many tickets were filed and requests queued between the records `before` and `after`. PURE. */
const recordedSince = (before: TrackerUpkeep, after: TrackerUpkeep): Readonly<{ filed: number; queued: number }> =>
  ({ filed: Math.max(0, (after.active ?? 0) - (before.active ?? 0)), queued: Math.max(0, (after.queued ?? 0) - (before.queued ?? 0)) });

/**
 * Where the mark's archive pass stands after a count of `active` against `limit` at `at`, from the record `before` it: asked for when the count first reaches the warning mark, and again at each later count while it stays above
 * {@link PRESSED_SHARE} of the limit and the last pass archived something, or ran {@link EMPTY_PASS_WAIT_MS} or more ago; dropped at or below that share, so the next reach asks again. A tracker with no limit has none. PURE.
 */
function markAfter(before: Pick<TrackerUpkeep, "markPass" | "lastArchived" | "archivedAt">, { active, limit }: ActiveCount, at: number): MarkPass | undefined {
  const { markPass, lastArchived, archivedAt } = before;
  if (limit === null || active <= PRESSED_SHARE * limit) return undefined;
  if (markPass === undefined) return active >= warnAt(limit) ? "due" : undefined;
  return lastArchived !== 0 || isDue(archivedAt, EMPTY_PASS_WAIT_MS, at) ? "due" : markPass;
}

/**
 * One archive pass of `ctx`'s board: the closed tickets old enough by the waits the last count puts in force ({@link archiveWaits}), then {@link toArchive}'s choice of them archived one at a time, each said through `say`,
 * and last one line with the pass's count. A pressed tracker is asked for every closed ticket, so the pass can record how many it keeps ({@link Split}). A source that cannot tell its tickets' pull requests archives nothing, since
 * an open one would not be seen. The pass is recorded as run, whatever it archived.
 */
async function archivePass(ctx: PoolContext, say: Say): Promise<void> {
  const { source, settings: { stateDir }, now } = ctx;
  const at = now();
  const count = loadUpkeep(stateDir);
  const waits = archiveWaits(count);
  const all = await source.closedTickets!(closedBefore(at, waits));
  const closed = oldEnough(all, at, waits);
  changeUpkeep(stateDir, (record) => passBegun(record, at));
  const archived = await archiveOld(ctx, { closed, at, waits }, say);
  const { split } = changeUpkeep(stateDir, (record) => passEnded(record, archived, waits.pressed ? splitOf(count.active!, all.length, archived) : undefined));
  if (source.pullStates !== undefined) say(passLine({ archived, old: closed.length, count, waits, split }));
}

/** `record` once a pass has read the closed tickets at `at`: it ran, has archived nothing yet, and the mark's ask is answered. PURE. */
const passBegun = (record: TrackerUpkeep, at: number): TrackerUpkeep => ({ ...record, archivedAt: at, lastArchived: 0, ...(record.markPass === "due" ? { markPass: "done" as const } : {}) });

/** Up to when a pass at `at` asks for closed tickets under `waits`: all of them of a pressed tracker, else those old enough. PURE. */
const closedBefore = (at: number, waits: ArchiveWaits): number => (waits.pressed ? at : at - shortestWait(waits));

/** `record` once a pass ended: it `archived` that many, and found `split`, which only a pressed tracker has. PURE. */
const passEnded = ({ split: _earlier, ...record }: TrackerUpkeep, archived: number, split: Split | undefined): TrackerUpkeep => ({ ...record, lastArchived: archived, ...(split === undefined ? {} : { split }) });

/** Archive through `ctx`'s tracker the choice of the closed tickets `old` enough, and answer how many. A tracker that cannot tell their pull requests archives none, which is told to `say`. */
async function archiveOld(ctx: PoolContext, old: OldEnough, say: Say): Promise<number> {
  if (ctx.source.pullStates === undefined) {
    sayUnchecked(old.closed, say);
    return 0;
  }
  return old.closed.length === 0 ? 0 : archiveEach(ctx, await chosen(ctx, old), say);
}

/** What a pass found of a tracker that held `active` tickets, `closed` of them closed, and `archived` of those. PURE. */
const splitOf = (active: number, closed: number, archived: number): Split => ({ open: Math.max(0, active - closed), closed, kept: closed - archived });

/** Say through `say` that the `closed` tickets old enough were not archived, when there are any: the tracker cannot say whether their pull requests are open. */
function sayUnchecked(closed: readonly ClosedTicket[], say: Say): void {
  if (closed.length > 0) say(`tracker upkeep: ${closed.length} closed tickets were not archived: the tracker cannot say whether their pull requests are open`);
}

/** What a pass's line says: what it archived of the `old` ones, the last `count` with the `waits` it put in force, and, of a pressed tracker, the `split` it found. */
type PassReport = Readonly<{ archived: number; old: number; count: Pick<TrackerUpkeep, "active" | "limit">; waits: ArchiveWaits; split?: Split }>;

/**
 * The pass's line: how many (`archived`) of the `old` closed tickets old enough it archived, the tracker's last `count` (its `active` and `limit`) with the `waits` it put in force, and the `split` of a pressed tracker. PURE.
 */
function passLine({ archived, old, count: { active, limit }, waits, split }: PassReport): string {
  const counted = active === null || limit === null ? "the tracker has not been counted" : `the tracker held ${active} of ${limit}`;
  const wait = waits.pressed ? "a ticket with no open related one waits 1 hour, else a canceled one 1 day and a done one 2" : "closed tickets wait 7 days";
  const found = split === undefined ? "" : `; ${split.open} open, ${split.closed} closed, ${split.kept} of those kept`;
  return `tracker upkeep: archive pass archived ${archived} of ${old} closed tickets old enough; ${counted}, so ${wait}${found}`;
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
    if (!(await archiveAndCount(ctx, { ticket, checks }, say))) break;
    archived += 1;
  }
  return archived;
}

/** Archive the ticket of `one` through `ctx`'s tracker, telling `say`, and take it off the recorded count, so the filing room is right before the next count. Answers whether the tracker archived it. */
async function archiveAndCount(ctx: PoolContext, one: Readonly<{ ticket: ClosedTicket; checks: ChecksFile }>, say: Say): Promise<boolean> {
  const done = await archiveOne(ctx.source, one, say);
  if (done) changeUpkeep(ctx.settings.stateDir, (record) => withArchived(withActive(record, -1), one.ticket, ctx.now()));
  return done;
}

/** `record` with `ticket`, archived at `now`, among those closed within {@link WINDOW_MS}, the time a closed ticket still covers a filing; the older ones are dropped. PURE. */
function withArchived(record: TrackerUpkeep, ticket: ClosedTicket, now: number): TrackerUpkeep {
  const { key, closedAt } = ticket;
  const all = Object.entries({ ...record.recentlyArchived, [key]: closedAt });
  return { ...record, recentlyArchived: Object.fromEntries(all.filter(([, at]) => now - at < WINDOW_MS)) };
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

/**
 * Record in `stateDir` that the tracker filed a ticket: one more active ticket than it last counted, and no refusal any more; then write the signals again. Nothing is written when nothing was counted and nothing refused. Answers as
 * {@link noteRefused} does.
 */
export function noteFiled(stateDir: string): string | null {
  return recorded(() => {
    const { refused, ...after } = loadUpkeep(stateDir);
    if (refused !== undefined || after.active !== null) writeSignals(stateDir, changeUpkeep(stateDir, () => withActive(after, 1)));
  });
}

/**
 * Record in `stateDir` that a request went to the ticket writer: it takes one place of the filing room until the next count. Nothing is written when nothing was ever counted. Answers as {@link noteRefused} does.
 */
export function noteQueued(stateDir: string): string | null {
  return recorded(() => {
    if (loadUpkeep(stateDir).active !== null) changeUpkeep(stateDir, (record) => ({ ...record, queued: (record.queued ?? 0) + 1 }));
  });
}

/** `record` with `by` more active tickets than it says, when it was ever counted. PURE. */
const withActive = (record: TrackerUpkeep, by: number): TrackerUpkeep => (record.active === null ? record : { ...record, active: record.active + by });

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
