// @ts-check
/** Which entries the sweep may take: old, its user's own, not kept by name or as a run's, and not still written below. */

import type { Dirent,Stats } from "node:fs";
import { realpathSync } from "node:fs";
import { lstat, opendir } from "node:fs/promises";
import { join,relative, resolve, sep } from "node:path";

import { BOARD_SET_ASIDE_PREFIX } from "../../../lib/state-files/set-aside.ts";
import { RUN_TMP_PREFIX } from "../../../test-host/session-temporary.ts";
import type { KeptName, Pass } from "../legacy-temporary.types.ts";
import type { IdleCheck,LegacyJudge } from "./takeable-entries.types.ts";

/** How long an entry must have gone unmodified before the sweep takes it. */
export const LEGACY_MIN_AGE_MS = 24 * 60 * 60_000;

/** The name a directory is renamed to before its removal starts, so a pass that stops half way can be finished by the next. */
export const DOOMED_PREFIX = BOARD_SET_ASIDE_PREFIX;

/** The names a session keeps alive without writing to them, or the system owns. A dot entry is kept unless it is a half-removed tree of this sweep's own. */
const KEPT = /^(?:\.(?!org-sweep-)|claude-\d+$|tmux-\d+$|ssh-|systemd-private-|snap-private-tmp$)/;

/** The most children of a directory whose age is read to tell whether something still writes in it. */
const CHILDREN_READ = 200;

/**
 * Which entries of `root` are the runs' own, whatever their age, so that the run sweep alone clears them: the entry that holds the pool's private base, or each run directory when `root` is the base. The base is read both as
 * it is written and where its links lead, since either may be inside `root`.
 * @param root the directory the sweep takes entries of
 * @param base the pool's private base, if it has one
 */
export function keptFor(root: string, base: string | undefined): KeptName {
  if (base === undefined) return () => false;
  const places = [relative(resolve(root), resolve(base)), relative(realPathOf(root), realPathOf(base))];
  const holders = new Set(places.map((place) => place.split(sep)[0]));
  const isBase = places.includes("");
  return (name) => holders.has(name) || (isBase && name.startsWith(RUN_TMP_PREFIX));
}

function realPathOf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

export async function takeableOf(names: readonly string[], pass: Pass): Promise<string[]> {
  const takeable: string[] = [];
  for (const name of names) {
    if (await isTakeable(name, pass)) takeable.push(name);
  }
  return takeable;
}

async function isTakeable(name: string, pass: Pass): Promise<boolean> {
  try {
    return await isTakeableEntry(name, await lstat(join(pass.config.root, name)), pass);
  } catch {
    return false;
  }
}

async function isTakeableEntry(name: string, info: Stats, pass: Pass): Promise<boolean> {
  const { config: { root }, uid, dev, now, isKept } = pass;
  const isOld = !isKept(name) && isLegacy(name, info, { uid, dev, now });
  return isOld && !(info.isDirectory() && !name.startsWith(DOOMED_PREFIX) && await isStillInUse(join(root, name), now));
}

/**
 * Is `name`, as `info` reads it, an entry this sweep takes: the user's own, on the same filesystem as the directory (`dev`: a mount point is not litter), a file, directory or link, not kept by name, and old (a half-removed
 * tree of this sweep's is taken at any age)? PURE.
 * @param name the entry's name in the directory
 * @param info the entry's stat, as `lstat` read it
 * @param given the user, filesystem and clock the entry is judged by
 * @param given.uid the user the sweep takes entries of
 * @param given.dev the filesystem of the directory
 * @param given.now the time the pass runs at, in epoch milliseconds
 */
export function isLegacy(name: string, info: Pick<Stats, "uid" | "dev" | "mtimeMs" | "isFile" | "isDirectory" | "isSymbolicLink">, { uid, dev, now }: LegacyJudge): boolean {
  if (info.uid !== uid || info.dev !== dev || KEPT.test(name)) return false;
  if (!info.isFile() && !info.isDirectory() && !info.isSymbolicLink()) return false;
  return name.startsWith(DOOMED_PREFIX) || now - info.mtimeMs >= LEGACY_MIN_AGE_MS;
}

/**
 * Is a directory still in use below its own mtime? A directory's mtime moves when an entry is added or removed, and a daemon that rewrites a lock file or a log in place never moves it, so the age of its first
 * {@link CHILDREN_READ} children counts too; a socket or pipe in it means a server may be listening there, and a directory that cannot be read is not known to be idle. PURE of the clock: reads the directory.
 * @param path the directory to ask
 * @param now the time the pass runs at, in epoch milliseconds
 */
async function isStillInUse(path: string, now: number): Promise<boolean> {
  try {
    await using stream = await opendir(path);
    return await isIdleBelow({ stream, path, now });
  } catch {
    return true;
  }
}

async function isIdleBelow({ stream, path, now }: IdleCheck): Promise<boolean> {
  for (let read = 0; read < CHILDREN_READ; read++) {
    const verdict = await childVerdict(await stream.read(), path, now);
    if (verdict !== "idle") return verdict === "active";
  }
  return false;
}

async function childVerdict(child: Dirent | null, path: string, now: number): Promise<"end" | "active" | "idle"> {
  if (child === null) return "end";
  const info = await lstat(join(path, child.name));
  return info.isSocket() || info.isFIFO() || now - info.mtimeMs < LEGACY_MIN_AGE_MS ? "active" : "idle";
}
