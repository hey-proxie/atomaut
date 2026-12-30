// @ts-check
/**
 * Empty the set-aside run directories beside the pool's passes (HEY-513). A pass removing so many entries could not keep up with what the runs leave, and it waited for them. A set-aside folder is nobody's by its name, so this
 * asks neither the queue nor herdr. It works a batch at a time, one call after another, and rests between batches, so the disk is left to the runs.
 * @module
 */
import { lstat, readdir, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { levelLine } from "../../lib/text/level-line.ts";
import { requirePrivate } from "../../test-host/private-temporary.ts";
import { RUN_TMP_PREFIX } from "../../test-host/session-temporary.ts";
import { parsePsi } from "../host-pressure/host-readings/psi.ts";
import { IO_FULL_MARK } from "../host-pressure/marks/io-full-mark.ts";
import { isBoardStopping } from "../pool/board-stop.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { Budget, isRemovedWithin } from "./bounded-removal.ts";
import type { NoteRemovalFailureOptions } from "./run-isolation.types.ts";
import type { EmptierRun, EmptierSeams, EmptierState, FolderRemoval } from "./set-aside-emptier.types.ts";

/** The name an ended run's folder is renamed to before its removal starts, so a removal a stop cut short is finished later. */
export const REMOVING_PREFIX = `${RUN_TMP_PREFIX}removing-`;

/** The most entries removed between two rests. */
export const BATCH_ENTRIES = 200;

/** The least rest after a batch. */
export const REST_MS = 1000;

/** How many times what a batch took the rest after it lasts, when that is more than {@link REST_MS}: removal is at most a fifth of the time on any disk. */
export const REST_FACTOR = 4;

/** How long between two reads of the pressure while it stays at the mark. */
export const PRESSURE_WAIT_MS = 5000;

/** The least time between two lines saying that folders are left to empty. */
const SAY_MS = 60 * 60_000;

export const MACHINE_SEAMS: EmptierSeams = {
  pause: (ms) => sleep(ms, undefined, { ref: false }),
  pressure: readIoPressure,
  now: Date.now,
};

/** Whether `name` is of a folder already set aside: nobody's, since a run of that name has a folder of its own. PURE. */
export const isSetAside = (name: string): boolean => name.startsWith(REMOVING_PREFIX);

/**
 * Start a loop over the set-aside folders under `base`, unless the pool has one running. The caller does not wait for it: `running` is there for a test to await.
 * @param context the pool's context
 * @param base the directory the run directories are under
 * @param seams the pause, pressure read and clock
 */
export function startEmptier(context: PoolContext, base: string, seams: EmptierSeams): void {
  const state = emptierState(context);
  if (state.running !== undefined) return;
  Object.assign(state, { running: runLoop({ context, base, seams, state }) });
}

/**
 * The pool's state of its emptier, made at the first pass, which is what `since` starts from.
 * @param context the pool's context, which keeps the state between passes
 */
export function emptierState(context: PoolContext): EmptierState {
  const sweeps = context.legacySweep;
  return (sweeps.emptier ??= { removed: 0, since: context.now() });
}

/** `/proc/pressure/io`, or null on a host without it. */
async function readIoPressure(): Promise<string | null> {
  try {
    return await readFile("/proc/pressure/io", "utf8");
  } catch {
    return null;
  }
}

/** Empty the folders of `run`, and leave the pool free to start the next loop. */
async function runLoop(run: EmptierRun): Promise<void> {
  try {
    await emptySetAside(run);
  } finally {
    Object.assign(run.state, { running: undefined });
  }
}

async function emptySetAside(run: EmptierRun): Promise<void> {
  const folders = await listOldestFirst(run.base);
  while (folders.length > 0 && !isBoardStopping()) {
    const tookMs = await removeOneBatch(run, folders);
    if (folders.length > 0) await rest(run, tookMs, folders.length);
  }
}

/** The set-aside folders under `base`, oldest first by the time in the name. */
async function listOldestFirst(base: string): Promise<string[]> {
  try {
    const names = await readdir(base);
    return names.filter((name) => isSetAside(name)).toSorted((one, other) => setAsideAt(one) - setAsideAt(other));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") log(`the private temp directories under ${base} could not be listed: ${(error as Error).message.split("\n", 1)[0]}`);
    return [];
  }
}

/** The time in `name`, a set-aside folder's. PURE. */
const setAsideAt = (name: string): number => Number(name.slice(REMOVING_PREFIX.length).split("-", 1)[0]);

/** Remove up to {@link BATCH_ENTRIES} entries under `base` from the front of `folders`, dropping each folder that is done with, count them in `state`, and answer how long `seams` says it took. */
async function removeOneBatch({ base, seams, state }: EmptierRun, folders: string[]): Promise<number> {
  const budget = new Budget(BATCH_ENTRIES);
  const startedAt = seams.now();
  while (budget.left > 0 && folders.length > 0) {
    if (await isDoneWith({ base, folder: folders[0], budget })) folders.shift();
  }
  Object.assign(state, { removed: state.removed + BATCH_ENTRIES - budget.left });
  return seams.now() - startedAt;
}

/** Whether this loop has no more to do with `folder` under `base`: it is gone within `budget`, or it cannot be removed, which is said and left to a later loop. */
async function isDoneWith({ base, folder, budget }: FolderRemoval): Promise<boolean> {
  try {
    return await isFolderGone({ base, folder, budget });
  } catch (error) {
    noteRemovalFailure({ error, base, name: folder });
    return true;
  }
}

/**
 * Say that a run's directory could not be removed. One that is already gone is nothing to say.
 * @param failure the error, and the directory it was for
 * @param failure.error what was thrown
 * @param failure.base the directory the run directories are under
 * @param failure.name the directory's name under `base`
 */
export function noteRemovalFailure({ error, base, name }: NoteRemovalFailureOptions): void {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") log(`the private temp directory ${join(base, name)} of a run that has ended could not be removed: ${(error as Error).message.split("\n", 1)[0]}`);
}

/** Remove what `budget` allows of `folder` under `base`. A symlink is removed as itself, never followed. */
async function isFolderGone({ base, folder, budget }: FolderRemoval): Promise<boolean> {
  const path = join(base, folder);
  const info = await lstat(path);
  if (info.isDirectory()) return await isRemovedWithin(path, (each) => requirePrivate(each, base), budget);
  await unlink(requirePrivate(path, base));
  budget.spend();
  return true;
}

/** Say that `left` folders are left, then rest for as long as a batch of `tookMs` earns, and on for as long as `run` finds the disk pressed. */
async function rest(run: EmptierRun, tookMs: number, left: number): Promise<void> {
  sayLeft(run, left);
  await run.seams.pause(Math.max(REST_MS, REST_FACTOR * tookMs));
  while (!isBoardStopping() && await isPressed(run.seams)) await run.seams.pause(PRESSURE_WAIT_MS);
}

async function isPressed({ pressure }: EmptierSeams): Promise<boolean> {
  const text = await pressure();
  const psi = text === null ? null : parsePsi(text);
  return psi !== null && psi.full.avg10 >= IO_FULL_MARK;
}

/** Say, at most once every {@link SAY_MS} of `context`, what `state` counts as removed under `base` since the last line, and that `left` ended folders are left. */
function sayLeft({ context, base, state }: EmptierRun, left: number): void {
  const now = context.now();
  if (state.saidAt !== undefined && now - state.saidAt < SAY_MS) return;
  log(levelLine(`the clean-up of ${base} has removed ${state.removed} entries since ${new Date(state.since).toISOString()}; ${left} ended folders are left to empty`, "info"));
  Object.assign(state, { saidAt: now, since: now, removed: 0 });
}
