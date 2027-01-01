/**
 * The bound on Node's compile cache under the tmp root (HEY-664). A program that loses its `NODE_COMPILE_CACHE` and `TMPDIR` writes it there, and the aged
 * family never takes the folder, because something writes in it every few minutes. So its entries are aged one by one.
 *
 * Not {@link sweepOne}: that reads worktree claims, renames the path and logs each removal, which is right for a tree and wrong for thousands of cache files.
 * No check for a holder either: Node reads an entry whole and makes a missing one again.
 */
import { readdirSync, type Stats, unlinkSync } from "node:fs";
import { join } from "node:path";

import { cacheFolderOf, rootRefusal, statOrNull } from "../compile-cache/cache-root.ts";
import { COMPILE_CACHE_DIR_NAME } from "../test-host/session-temporary.ts";
import type { CompileCacheAct, CompileCacheAt, CompileCacheCount, CompileCachePass } from "./compile-cache-entries.types.ts";
import { statusOf } from "./entry-age-and-owner.ts";
import type { SweepRun } from "./index.types.ts";
import { ACTIVITY_WINDOW_MS, PAUSE_BETWEEN_REMOVALS_MS } from "./run-options.ts";
import { sleep } from "./sweep-one.ts";

/**
 * Removes the entries of `<tmp root>/node-compile-cache` last written over {@link ACTIVITY_WINDOW_MS} ago, within what is left of the run's budget and time.
 * Only a regular file of the run's user, directly inside one of that user's version folders, is an entry; no link is followed.
 * No cap on the entries read: a directory's order is arbitrary, and a cap could hide old entries behind young ones for ever.
 * @param run the run's state
 * @returns what was done, or undefined when there is no such folder or no user to own its entries
 */
export function sweepCompileCache(run: SweepRun): CompileCacheCount | undefined {
  const root = join(run.temporaryRoot, COMPILE_CACHE_DIR_NAME);
  const count: CompileCacheCount = { dryRun: run.deps.dryRun ?? true, read: 0, removed: 0, failed: [] };
  const { uid } = run;
  if (uid === undefined) return undefined;
  const isThere = attempt({ path: root, count }, () => statOrNull(root) !== null);
  if (isThere === false) return undefined;
  if (isThere) takeRoot(root, uid, { run, count });
  return count;
}

function takeRoot(root: string, uid: number, pass: CompileCachePass): void {
  const { run, count } = pass;
  if (rootRefusal(root) !== null || !isOwn(root, run)) return;
  for (const folder of namesIn(root, count)) {
    if (cacheFolderOf(folder, uid) !== null) takeFolder(join(root, folder), pass);
  }
}

function namesIn(directory: string, count: CompileCacheCount): string[] {
  return attempt({ path: directory, count }, () => readdirSync(directory)) ?? [];
}

function takeFolder(folder: string, pass: CompileCachePass): void {
  const { run, count } = pass;
  if (!doesGoOn(run)) return;
  const isDirectory = attempt({ path: folder, count }, () => statOrNull(folder)?.isDirectory());
  if (isDirectory !== true || !isOwn(folder, run)) return;
  for (const name of namesIn(folder, count)) {
    if (!doesGoOn(run)) return;
    tryEntry(join(folder, name), pass);
  }
}

function tryEntry(path: string, pass: CompileCachePass): void {
  attempt({ path, count: pass.count }, () => takeEntry(path, pass));
}

/** Whether the `run` may go on: removals are left in its budget and its time is not up. */
function doesGoOn(run: SweepRun): boolean {
  return !run.budget.isSpent() && Date.now() < run.stopAt;
}

function takeEntry(path: string, pass: CompileCachePass): void {
  const { run, count } = pass;
  const info = statOrNull(path);
  if (info === null) return;
  count.read += 1;
  if (!isOldEntry(path, info, run)) return;
  if (!count.dryRun) remove(path, run);
  run.budget.spend();
  count.removed += 1;
}

/** Removes the entry at `path` and pauses as the `run` does after each removal. */
function remove(path: string, run: SweepRun): void {
  unlinkSync(path);
  (run.deps.pause ?? sleep)(PAUSE_BETWEEN_REMOVALS_MS);
}

/** Whether what is at `path`, with its `info`, is a regular file of the `run`'s user, last written over the window ago. */
function isOldEntry(path: string, info: Stats, run: SweepRun): boolean {
  return info.isFile() && run.now - info.mtimeMs > ACTIVITY_WINDOW_MS && isOwn(path, run);
}

/**
 * Whether `path` belongs to the run's user `uid`, as `owner` reads it, by `lstat` unless a test replaces it. The folders are asked too: another user who owns one could swap it for a link between the look and the removal,
 * and so have this user's old files removed from wherever the link leads.
 */
function isOwn(path: string, { owner = statusOf, uid }: SweepRun): boolean {
  const status = owner(path);
  return status !== "unknown" && status.uid === uid;
}

/** Runs `act` on the `path`. Something that has gone meanwhile counts for nothing; any other failure is added to `count`, and the run goes on. */
function attempt<Result>({ path, count }: CompileCacheAt, act: CompileCacheAct<Result>): Result | undefined {
  try {
    return act();
  } catch (error) {
    noteFailure({ path, count }, error as NodeJS.ErrnoException);
    return undefined;
  }
}

function noteFailure({ path, count }: CompileCacheAt, { code, message }: NodeJS.ErrnoException): void {
  if (code !== "ENOENT") count.failed.push({ path, reason: message });
}
