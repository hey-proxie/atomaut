// @ts-check
/** Who is still writing to `/tmp`: the prefixes most of its recently modified entries carry. */

import { lstat,readdir } from "node:fs/promises";
import { join } from "node:path";

import type { TemporaryWriter } from "../host-alerts.types.ts";

/** How far back an entry of `/tmp` is "still being written": the alert names the prefixes of the entries modified in this time (A11-303). */
export const TMP_WRITERS_WINDOW_MS = 60 * 60_000;

/** How many prefixes the alert names. */
export const TMP_WRITERS_NAMED = 5;

/** The most entries of `/tmp` whose age is read for the alert, in batches of {@link TMP_WRITERS_BATCH}: the count is of the whole directory, the writers are named from this many. */
export const TMP_WRITERS_EXAMINED = 10_000;

const TMP_WRITERS_BATCH = 64;

/**
 * The prefixes of the entries of `root` modified since `since`, who is still writing there. One `readdir` (the listing the count already makes), then an `lstat` of each of at most {@link TMP_WRITERS_EXAMINED} entries in
 * batches, so it neither holds the thread nor reads a directory of a million entries one by one; an entry that is gone by then is not counted.
 */
export async function temporaryWritersIn(root: string, since: number): Promise<readonly TemporaryWriter[]> {
  const listed = await readdir(root);
  const names = listed.slice(0, TMP_WRITERS_EXAMINED);
  const recent: string[] = [];
  for (let at = 0; at < names.length; at += TMP_WRITERS_BATCH) {
    const batch = await Promise.all(names.slice(at, at + TMP_WRITERS_BATCH).map((name) => recentEntry(root, name, since)));
    recent.push(...batch.filter((name): name is string => name !== null));
  }
  return topPrefixes(recent);
}

async function recentEntry(root: string, name: string, since: number): Promise<string | null> {
  try {
    const stat = await lstat(join(root, name));
    return stat.mtimeMs >= since ? name : null;
  } catch {
    return null;
  }
}

/** The {@link TMP_WRITERS_NAMED} prefixes most of `names` carry, most first and by name among equals. PURE. */
export function topPrefixes(names: readonly string[]): readonly TemporaryWriter[] {
  const counts = new Map<string, number>();
  for (const name of names) {
    const prefix = prefixOf(name);
    counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
  }
  return [...counts].map(([prefix, count]) => ({ prefix, count })).toSorted((a, b) => b.count - a.count || a.prefix.localeCompare(b.prefix)).slice(0, TMP_WRITERS_NAMED);
}

/**
 * The prefix a temporary name starts with, as its source leaves it: the leading words of the name, each ended by a `-`, `_` or `.`, up to three, and not the random tail `mkdtemp` adds. `ae-pw-Xk3j2L` is `ae-pw-*`,
 * `tmp.Xk3j2L` is `tmp.*`, and a name that starts with a number or a long token is `(other)`. A new leak then points at the test or tool that makes it. PURE.
 * @param name the temporary name, as it is in `/tmp`
 */
export function prefixOf(name: string): string {
  const words = name.split(/(?<=[-_.])/).filter((piece) => /[-_.]$/.test(piece));
  const leading: string[] = [];
  for (const word of words.slice(0, 3)) {
    if (!/^[A-Za-z][A-Za-z0-9]{0,7}[-_.]$/.test(word)) break;
    leading.push(word);
  }
  return leading.length === 0 ? "(other)" : `${leading.join("")}*`;
}
