// @ts-check
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { withinTime } from "../../install/time-limit.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { factOf, isUnreadable } from "../../lib/unreadable.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import { heldBySweep, isInstalled, mergesIn } from "../after-merge/installed.ts";
import type { Merge } from "../after-merge/installed.types.ts";
import { boardGuard } from "../missing-tickets/board.ts";
import { forgetMissing, GONE, postOnTicket } from "../missing-tickets/post.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { toolPinOf } from "../pool-prepare/pool-pin.ts";
import { dismiss, enqueue, find, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { BACKFILLED, figureOfDescription, readFigure, RELIABILITY_LABEL } from "./figures.ts";
import { changeWatches, loadWatches, reliabilityWatchesPath } from "./store.ts";
import type { WatchesFile } from "./store.types.ts";
import type { DoStepJob, ParsedPackage, Step, SweepRead } from "./sweep.types.ts";
import { readingsOf, reopenComment } from "./text.ts";
import { advance, doesOweReopen, newWatch, reopened, reopenStepDone } from "./watch.ts";
import type { Facts, Watch } from "./watch.types.ts";

/** The state a reopened ticket is put in when the board's settings name no working state: the one a team starts its work in. */
const REOPEN_STATE = "Todo";

/** What the sweep has said already, so a refusal that holds for ever is said once: by ticket and step. */
const said = new Set<string>();
const sayOnce = (key: string, line: string): void => {
  if (said.has(`${key} ${line}`)) return;
  said.add(`${key} ${line}`);
  log(line);
};

/**
 * `ask`, given the time the board's other tracker reads are (`context.readMs`): a call that never answers is a failure of the step, not a sweep that never ends.
 * @param context the pool whose read time bounds the call
 * @param what what the call is for, in the failure's message
 * @param ask the tracker call to bound
 */
const within = <T>(context: PoolContext, what: string, ask: Promise<T>): Promise<T> => withinTime(context.readMs, `the tracker's ${what}`, ask);

const isReliability = (ticket: Pick<Ticket, "labels">): boolean => (ticket.labels ?? []).some(({ name }) => name.toLowerCase() === RELIABILITY_LABEL);

/** How long a held watch is kept after its last reading: it is then dropped, and a ticket closed again is enrolled afresh. */
const HELD_KEPT_MS = 30 * 24 * 60 * 60_000;

/** How long a reopened ticket may stay completed with no fix merged on its run log before the close is taken to be a fix made by hand: well past the time the board takes to record a merge, which the tracker's close comes ahead of. */
export const HAND_FIX_AFTER_MS = 30 * 60_000;

/**
 * Whether `watch`'s ticket has been completed again for {@link HAND_FIX_AFTER_MS}.
 * @param context the pool whose clock is read
 * @param watch the watch to check
 */
const isClosedLongEnough = (context: PoolContext, watch: Watch): boolean => watch.state === "watching" && watch.closedAt !== undefined && context.now() - watch.closedAt >= HAND_FIX_AFTER_MS;

/**
 * Whether a watch the board reopened has no window yet, so it waits for a fix merged since and a release after it.
 * @param watch the watch to check
 */
const isAwaitingReleaseAfterReopen = (watch: Watch): boolean => watch.reopenedAt !== undefined && watch.began === undefined;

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

/** The pools whose sweep is under way: two refreshes that overlap must not both reopen a ticket. Every tracker call of a sweep is bounded by `readMs`, so a sweep ends. */
const sweeping = new WeakSet<PoolContext>();

/**
 * One sweep, run at the end of each tracker refresh: the tickets labelled `board-reliability` on the queue, and the tickets the epic closed before there was a watch, are watched; each watch is advanced by what the tracker says of its ticket, whether
 * its fix is installed and the figure `/api/health` serves; and a ticket whose figure breached is reopened once, with the readings, and queued. A file that cannot be read changes nothing, and is logged.
 * A ticket reopened and closed again is watched again from that close.
 * @param context the pool whose queue and tracker the sweep reads
 */
export async function syncReliabilityWatches(context: PoolContext): Promise<void> {
  if (context.deps.healthFigures === undefined || sweeping.has(context)) return;
  sweeping.add(context);
  await sweepOnce(context);
}

async function sweepOnce(context: PoolContext): Promise<void> {
  const path = reliabilityWatchesPath(context.settings.stateDir);
  try {
    const swept = await attemptAsync(() => sweepWatches(context, path));
    if (!swept.ok) log(`the reliability watches in ${path} could not be swept: ${messageOf(swept.error)}`);
  } finally {
    sweeping.delete(context);
  }
}

/**
 * Enrol the tickets of `context`'s queue in the watches at `path`, advance each watch by what the tracker and `/api/health` say, and finish the reopens they owe.
 * @param context the pool whose queue is enrolled and whose tracker is read
 * @param path the watches file the sweep reads and changes
 */
async function sweepWatches(context: PoolContext, path: string): Promise<void> {
  const enrolment = changeWatches(path, (file) => enrolled(file, context.store.get(), context.now()));
  const keys = Object.values(enrolment.watches).filter(({ state }) => state !== "held").map(({ key }) => key);
  const completed = await completedAmong(context, keys);
  const held = await heldBySweep({ toolRoot: toolPinOf(context).toolRoot, merges: (key) => mergesIn(context.store.get().runLog?.[key]) }, keys);
  changeWatches(path, (file) => advancedWatches(context, file, { completed, held }));
  await reopenOwed(context, path);
}

function advancedWatches(context: PoolContext, file: WatchesFile, read: SweepRead): WatchesFile {
  const watches = Object.fromEntries(Object.entries(file.watches).map(([key, was]) => {
    const merged = notingFixRelease(context, was);
    const watch = read.completed?.get(key) === true ? notingHandFix(context, merged) : merged;
    return [key, advance(watch, factsOf(context, watch, read))];
  }));
  return JSON.stringify(watches) === JSON.stringify(file.watches) ? file : { watches };
}

/**
 * Finish the reopen each watch of `path` owes.
 * @param context the pool the reopen steps act on
 * @param path the watches file the owed reopens are read from
 */
async function reopenOwed(context: PoolContext, path: string): Promise<void> {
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

/**
 * The facts of one sweep for `watch`: the clock, whether its ticket is completed and its fix installed, and the figure it names as `/api/health` serves it now.
 * @param context the pool whose clock and figures are read
 * @param watch the watch the facts are for
 * @param read what the sweep read before it decides
 * @param read.completed the tracker's completed flags for the watches' tickets, or null when it could not say
 * @param read.held the merge commits the running version holds
 */
function factsOf(context: PoolContext, watch: Watch, { completed, held }: SweepRead): Facts {
  const now = context.now();
  const figures = context.deps.healthFigures?.() ?? null;
  const value = figures === null || watch.spec === null ? null : readFigure(watch.spec.figure, figures);
  const isInstalledHere = isFixInstalled(context, watch, held);
  const isCompleted = completed?.get(watch.key) ?? null;
  if (!isInstalledHere && isCompleted === true && isAwaitingReleaseAfterReopen(watch)) {
    sayOnce(`${watch.key}:unwatched`, `${watch.key}: completed again after the board reopened it, but its figure is not watched yet: it waits for a fix merged since the reopen (none is on its run log) and a release installed after it, or, if none merges within ${HAND_FIX_AFTER_MS / 60_000} minutes of the close, for the next release after that`);
  }
  return { now, completed: isCompleted, installed: isInstalledHere, read: figures === null || value === null ? null : { value, readings: readingsOf(figures, now) } };
}

/**
 * Whether `watch`'s fix is on this host. A ticket the board reopened counts only the fixes merged since, and those only once a release other than the one it ran when it first saw them is installed: the
 * first fix's acceptance file is still in the tool folder, so `isInstalled` alone would begin the window before the second fix is released. A backfilled ticket's first window needs no release (its fix was installed long before there was a watch), but once the board has reopened it, its next fix is a new one and is held to the same rule.
 * @param context the pool whose tool folder is checked
 * @param watch the watch whose fix is checked
 * @param held the merge commits the running version holds
 */
function isFixInstalled(context: PoolContext, watch: Watch, held: ReadonlySet<string>): boolean {
  if (watch.origin === "backfill" && watch.reopenedAt === undefined) return true;
  const toolRoot = toolPinOf(context).toolRoot;
  const merges = fixMerges(context, watch);
  if (watch.reopenedAt === undefined) return isInstalled({ toolRoot, now: context.now, merges: () => merges, held }, watch.key);
  if (watch.releaseAtFix === undefined) return false;
  const isReleased = isUnreadable(watch.releaseAtFix) || releaseOf(toolRoot) !== watch.releaseAtFix;
  return isReleased && isInstalled({ toolRoot, now: context.now, merges: () => merges, held }, watch.key);
}

/**
 * The merges of `watch`'s ticket that count for its window: after the board's last reopen, only the fixes merged since.
 * @param context the pool whose run log holds the merges
 * @param watch the watch whose ticket's merges are listed
 */
function fixMerges(context: PoolContext, watch: Watch): readonly Merge[] {
  const merges = mergesIn(context.store.get().runLog?.[watch.key]);
  const { reopenedAt } = watch;
  return reopenedAt === undefined ? merges : merges.filter(({ at }) => at > reopenedAt);
}

/** The release this host runs, by the tool folder of `context`, as a watch notes it: a read that failed when it cannot be read. */
const releaseNoted = (context: PoolContext) => factOf(releaseOf(toolPinOf(context).toolRoot), "the release this host runs could not be read");

/**
 * The release the tool folder holds: its `package.json` version, or null when there is no folder or it names none.
 * @param toolRoot the tool folder, or undefined when there is none
 */
function releaseOf(toolRoot: string | undefined): string | null {
  if (toolRoot === undefined) return null;
  return releaseInFolder(toolRoot);
}

function releaseInFolder(toolRoot: string): string | null {
  try {
    const { version } = JSON.parse(readFileSync(join(toolRoot, "package.json"), "utf8")) as ParsedPackage;
    return typeof version === "string" ? version : null;
  } catch {
    return null;
  }
}

/**
 * `watch`, whose ticket the tracker has completed, with the release this host runs noted when its close has gone {@link HAND_FIX_AFTER_MS} with no fix merged on its run log: the close is taken for a fix made by hand.
 * @param context the pool whose tool folder names the release
 * @param watch the completed watch
 */
function notingHandFix(context: PoolContext, watch: Watch): Watch {
  if (watch.reopenedAt === undefined || watch.releaseAtFix !== undefined) return watch;
  if (!isClosedLongEnough(context, watch) || fixMerges(context, watch).length > 0) return watch;
  return { ...watch, releaseAtFix: releaseNoted(context), closeTakenForFix: true };
}

/**
 * `watch` with the release this host runs noted, the first sweep that sees a fix merged after its reopen. A merge recorded after the close was taken for the fix ({@link notingHandFix}) is the fix: the release is noted
 * again, so a release installed between the two does not begin the window.
 * @param context the pool whose tool folder names the release
 * @param watch the watch the release is noted on
 */
function notingFixRelease(context: PoolContext, watch: Watch): Watch {
  if (watch.reopenedAt === undefined || fixMerges(context, watch).length === 0) return watch;
  if (watch.releaseAtFix !== undefined && watch.closeTakenForFix !== true) return watch;
  const rest = withoutKeys(watch, "closeTakenForFix");
  return { ...rest, releaseAtFix: releaseNoted(context) };
}

/**
 * Which of `keys` the tracker has completed, or null when it could not say (a tracker without `stateTypes`, or one that failed).
 * @param context the pool whose tracker reads the states
 * @param keys the keys of the tickets whose states are read
 */
async function completedAmong(context: PoolContext, keys: readonly string[]): Promise<ReadonlyMap<string, boolean> | null> {
  if (keys.length === 0) return new Map();
  const { source } = context;
  return hasFeatures(source, "stateTypes") ? completedRead(context, source, keys) : null;
}

async function completedRead(context: PoolContext, source: Offering<TicketSource, "stateTypes">, keys: readonly string[]): Promise<ReadonlyMap<string, boolean> | null> {
  try {
    return new Map([...(await within(context, "read of the states of the reliability tickets", source.stateTypes(keys)))].map(([key, type]) => [key, type === "completed"]));
  } catch (error) {
    sayOnce("states", `the reliability watches could not read their tickets' states: ${messageOf(error)}`);
    return null;
  }
}

/**
 * The file with every ticket on the queue labelled `board-reliability` watched, and the tickets the epic closed before there was a watch held to the figures {@link BACKFILLED} names.
 * @param file the watches file as it is read
 * @param queue the queue whose tickets are enrolled
 * @param now the time the watches are enrolled at
 */
function enrolled(file: WatchesFile, queue: Queue, now: number): WatchesFile {
  const watches: Record<string, Watch> = Object.fromEntries(Object.entries(file.watches).filter(([, watch]) => watch.state !== "held" || now - (watch.last?.at ?? now) < HELD_KEPT_MS));
  for (const { ticket } of queue.entries) {
    if (isReliability(ticket)) watches[ticket.key] = withTicketsFigure(watches[ticket.key], ticket);
  }
  for (const [key, spec] of Object.entries(BACKFILLED)) {
    const entry = queue.entries.find(({ ticket }) => ticket.key === key)?.ticket;
    watches[key] ??= newWatch({ key, title: entry?.title ?? key, url: entry?.url ?? null, origin: "backfill" }, spec);
  }
  return JSON.stringify(watches) === JSON.stringify(file.watches) ? file : { watches };
}

/**
 * The watch of a ticket as its description now names its figure: a spec, or the reason it has none.
 * @param watch the watch the ticket already has, or undefined when it has none
 * @param ticket the ticket whose description names the figure
 */
function withTicketsFigure(watch: Watch | undefined, ticket: Ticket): Watch {
  const parsed = figureOfDescription(ticket.description);
  const spec = parsed.kind === "figure" ? parsed.spec : null;
  const why = parsed.kind === "refused" ? parsed.why : (parsed.kind === "none" ? "its Done-when has no `Figure:` line" : undefined);
  if (watch === undefined) return newWatch({ key: ticket.key, title: ticket.title, url: ticket.url, origin: "ticket" }, spec, why);
  if (watch.origin === "backfill" || watch.state === "held") return watch;
  const rest = withoutKeys(watch, "why");
  return { ...rest, title: ticket.title, spec, ...(why !== undefined && { why }) };
}
