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
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { ActiveCount } from "../../plugins/contracts/tracker-records.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import { loadSignals,setSignals } from "../board-signals/store.ts";
import { isCheckedRunSignal } from "../checked-runs/detect.ts";
import { syncCheckedRuns } from "../checked-runs/sweep.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { archiveWaits, PRESSED_SHARE } from "./archive-choice.ts";
import type { MarkPass,TrackerUpkeep } from "./index.types.ts";
import { limitSignals,warnAt } from "./limit.ts";
import { changeUpkeep,loadUpkeep } from "./state.ts";
import type { ArchivingContext, Count, CountingContext, RecordWrite,Say, SinceCount } from "./sweep.types.ts";
import { withActive } from "./sweep/active-count.ts";
import { archivePass } from "./sweep/archive-pass.ts";

/** How often the tracker's tickets are counted: a count costs one or two calls. */
export const COUNT_EVERY_MS = 15 * 60 * 1000;
/** How often closed tickets are archived: nothing is urgent once a tracker near its limit is reported. */
export const ARCHIVE_EVERY_MS = 6 * 60 * 60 * 1000;
/** How long after a pass of a marked tracker that archived nothing the next one is asked for: a tracker full of open tickets is not read at every count. */
export const EMPTY_PASS_WAIT_MS = 60 * 60 * 1000;
/** The boards whose upkeep is running now: a refresh that starts while the last one's upkeep is still archiving leaves it to finish, rather than count and archive a second time beside it. */
const running = new WeakSet<PoolContext>();

/**
 * Settle the `checked` runs of `context`'s board, then count, archive and write its tracker-upkeep signals, unless its upkeep is running already. A count or an archive pass that fails is said through `say`, the board's log unless a test replaces it, and
 * the signals are still written from what the record holds; each is tried again at the next refresh it is due.
 */
export async function syncTrackerUpkeep(context: PoolContext, say: Say = log): Promise<void> {
  if (running.has(context)) return;
  running.add(context);
  await refreshWhileRunning(context, say);
}

/**
 * Runs the refresh of `context`'s board, then frees the board for the next sweep whatever way the refresh ends.
 * @param context the board
 * @param say where what is said goes
 */
async function refreshWhileRunning(context: PoolContext, say: Say): Promise<void> {
  try {
    await refresh(context, say);
  } finally {
    running.delete(context);
  }
}
/** The `checked` runs of `context`'s board, whatever its tracker, then the upkeep of a tracker that has any; each failure is said through `say`, and neither stops the other. */
async function refresh(context: PoolContext, say: Say): Promise<void> {
  await settleCheckedRuns(context, say);
  if (doesKeepUp(context)) await upkeep(context, say);
}

/** Settles the checked runs of `context`'s board; a failure is said through `say`, and does not stop the upkeep. */
async function settleCheckedRuns(context: PoolContext, say: Say): Promise<void> {
  try {
    await syncCheckedRuns(context, say);
  } catch (error: unknown) {
    say(`tracker upkeep: the checked runs could not be settled: ${messageOf(error)}`);
  }
}
/** Whether the tracker of `context` implements any of contract 1.11's upkeep: a count, or the closed list with the archive. PURE. */
const doesKeepUp = (context: PoolContext): boolean => doesCount(context) || doesArchive(context);

/** Whether the tracker of `context` can count its active tickets. PURE. */
const doesCount = (context: PoolContext): context is CountingContext => hasFeatures(context.source, "activeTicketCount");

/** Whether the tracker of `context` can list its closed tickets and archive one. PURE. */
const doesArchive = (context: PoolContext): context is ArchivingContext => hasFeatures(context.source, "closedTickets", "archive");

/** The count and the archive pass of `context`'s board that are due, each failure said through `say`, then its signals written. */
async function upkeep(context: PoolContext, say: Say): Promise<void> {
  const { settings: { stateDir: stateDirectory }, now } = context;
  const before = loadUpkeep(stateDirectory);
  if (doesCount(context) && isDue(before.countedAt, COUNT_EVERY_MS, now())) await countOrSay(context, say);
  const counted = loadUpkeep(stateDirectory);
  if (doesArchive(context) && isPassDue(counted, now())) await archiveOrSay(context, say);
  writeSignals(stateDirectory, loadUpkeep(stateDirectory));
}

/** Counts the tickets of `context`'s board; a failure is said through `say`. */
async function countOrSay(context: CountingContext, say: Say): Promise<void> {
  const { source, settings: { stateDir: stateDirectory }, now } = context;
  try {
    await countTickets(source, stateDirectory, now());
  } catch (error: unknown) {
    say(`tracker upkeep: could not count the tracker's tickets: ${messageOf(error)}`);
  }
}

/** Runs the archive pass of `context`'s board; a failure is said through `say`. */
async function archiveOrSay(context: ArchivingContext, say: Say): Promise<void> {
  try {
    await archivePass(context, say);
  } catch (error: unknown) {
    say(`tracker upkeep: the archive pass could not read what it needs: ${messageOf(error)}`);
  }
}
/** Whether an archive pass is due at `now`: the record's `markPass` asks for one, or {@link ARCHIVE_EVERY_MS} have passed since `archivedAt`, the last. PURE. */
const isPassDue = ({ markPass, archivedAt }: TrackerUpkeep, now: number): boolean => markPass === "due" || isDue(archivedAt, ARCHIVE_EVERY_MS, now);

/** Whether the time `last` (ms, or null for never) is `every` or more before `now`. PURE. */
const isDue = (last: number | null, every: number, now: number): boolean => last === null || now - last >= every;

/**
 * Record the count `source` answers, asked for at `at`, in `stateDirectory`, and drop a refusal of a new ticket once the count is below the limit. A refusal, a filing and a queued request recorded while the count was being read may
 * be newer than the count, and are kept: counting one twice holds one place more until the next count, losing it would file into the reserve.
 */
async function countTickets(source: Offering<TicketSource, "activeTicketCount">, stateDirectory: string, at: number): Promise<void> {
  const before = loadUpkeep(stateDirectory);
  const count = await source.activeTicketCount();
  changeUpkeep(stateDirectory, (record) => countedRecord(record, { before, count, at }));
}
/** `record` with the count `read` in it. PURE. */
function countedRecord(record: TrackerUpkeep, read: Count): TrackerUpkeep {
  const { refused, markPass, split, ...kept } = record;
  const { before, count: { active, limit }, at } = read;
  const since = recordedSince(before, record);
  const isKeep = refused !== undefined && ((limit !== null && active >= limit) || refused.at > at);
  const mark = markAfter({ ...kept, markPass }, { active, limit }, at);
  const pressed = archiveWaits({ active, limit }).pressed;
  return { ...kept, countedAt: at, active: active + since.filed, limit, queued: since.queued === 0 ? undefined : since.queued, ...(isKeep && { refused }), ...(mark !== undefined && { markPass: mark }), ...(!(split === undefined || !pressed) && { split }) };
}

/** How many tickets were filed and requests queued between the records `before` and `after`. PURE. */
const recordedSince = (before: TrackerUpkeep, after: TrackerUpkeep): Readonly<SinceCount> =>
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
 * Record in `stateDirectory` the tracker's refusal of a new ticket, `message`, at `at`, and write the signal at once, so `needs_attention` lists it before the next count. Answers null once it is written, else the sentence
 * that says why it is not, which the write route adds to its answer: the answer is still the tracker's.
 */
export function noteRefused(stateDirectory: string, message: string, at: number): string | null {
  return recorded(() => writeSignals(stateDirectory, changeUpkeep(stateDirectory, (record) => ({ ...record, refused: { at, message } }))));
}

/**
 * Record in `stateDirectory` that the tracker filed a ticket: one more active ticket than it last counted, and no refusal any more; then write the signals again. Nothing is written when nothing was counted and nothing refused. Answers as
 * {@link noteRefused} does.
 */
export function noteFiled(stateDirectory: string): string | null {
  return recorded(() => {
    const { refused, ...after } = loadUpkeep(stateDirectory);
    if (refused !== undefined || after.active !== null) writeSignals(stateDirectory, changeUpkeep(stateDirectory, () => withActive(after, 1)));
  });
}

/**
 * Record in `stateDirectory` that a request went to the ticket writer: it takes one place of the filing room until the next count. Nothing is written when nothing was ever counted. Answers as {@link noteRefused} does.
 */
export function noteQueued(stateDirectory: string): string | null {
  return recorded(() => {
    if (loadUpkeep(stateDirectory).active !== null) changeUpkeep(stateDirectory, (record) => ({ ...record, queued: (record.queued ?? 0) + 1 }));
  });
}

/** Run `write`, and answer null when it ended, else the sentence that the record of the tracker's plan limit could not be written, with why. */
function recorded(write: RecordWrite): string | null {
  try {
    write();
    return null;
  } catch (error) {
    return `the board could not record it in tracker-upkeep.json: ${messageOf(error)}`;
  }
}

/** Write `stateDirectory`'s tracker-upkeep signals from its record `record`. */
function writeSignals(stateDirectory: string, record: TrackerUpkeep): void {
  setSignals(stateDirectory, "tracker-upkeep", [...limitSignals(record), ...loadSignals(stateDirectory).filter(isCheckedRunSignal)]);
}
