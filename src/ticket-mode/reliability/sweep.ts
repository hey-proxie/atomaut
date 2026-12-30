// @ts-check
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import { factOf, isUnreadable } from "../../lib/unreadable.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import { heldBySweep, isInstalled,mergesIn } from "../after-merge/due/installed.ts";
import type { Merge } from "../after-merge/due/installed.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { toolPinOf } from "../pool-prepare/pool-pin.ts";
import { readFigure } from "./figures.ts";
import { changeWatches, reliabilityWatchesPath } from "./store.ts";
import type { WatchesFile } from "./store.types.ts";
import type { ParsedPackage,SweepRead } from "./sweep.types.ts";
import { enrolled } from "./sweep/enrolment.ts";
import { reopenOwed } from "./sweep/reopen.ts";
import { sayOnce, within } from "./sweep/tracker-call.ts";
import { readingsOf } from "./text.ts";
import { advance } from "./watch.ts";
import type { Facts, Watch } from "./watch.types.ts";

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
export const isAwaitingReleaseAfterReopen = (watch: Watch): boolean => watch.reopenedAt !== undefined && watch.began === undefined;

/**
 * Whether `watch`'s fix is on this host. A ticket the board reopened counts only the fixes merged since, and those only once a release other than the one it ran when it first saw them is installed: the
 * first fix's acceptance file is still in the tool folder, so `isInstalled` alone would begin the window before the second fix is released. A backfilled ticket's first window needs no release (its fix was installed long before there was a watch), but once the board has reopened it, its next fix is a new one and is held to the same rule.
 * @param context the pool whose tool folder is checked
 * @param watch the watch whose fix is checked
 * @param held the merge commits the running version holds
 */
export function isFixInstalled(context: PoolContext, watch: Watch, held: ReadonlySet<string>): boolean {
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
export function notingHandFix(context: PoolContext, watch: Watch): Watch {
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
export function notingFixRelease(context: PoolContext, watch: Watch): Watch {
  if (watch.reopenedAt === undefined || fixMerges(context, watch).length === 0) return watch;
  if (watch.releaseAtFix !== undefined && watch.closeTakenForFix !== true) return watch;
  const rest = withoutKeys(watch, "closeTakenForFix");
  return { ...rest, releaseAtFix: releaseNoted(context) };
}
