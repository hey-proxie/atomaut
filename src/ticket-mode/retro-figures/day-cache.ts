/**
 * `tickets/retro-days.json` (HEY-440): the merged pull requests of each day that ended more than 24 hours ago, which no longer change, so that they are read once. Kept {@link DAYS_KEPT} days.
 *
 * `stale` names the entries to read again once. A file without it was written by an earlier release, whose pull requests do not say what they follow (HEY-636), so all its entries are stale: each stands until its day is read again.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { attempt } from "../../lib/attempt.ts";
import type { DayCache, DayCacheFile, HeldDays } from "./day-cache.types.ts";
import { DAY_MS, DAYS_KEPT } from "./record.ts";

export const dayCachePath = (stateDirectory: string): string => join(stateDirectory, "tickets", "retro-days.json");

/** The cache of `stateDirectory`; empty when there is none or it cannot be read, since everything in it can be read again. */
export const loadDayCache = (stateDirectory: string): DayCache => fileIn(stateDirectory).days ?? {};

function fileIn(stateDirectory: string): DayCacheFile {
  const read = attempt(() => JSON.parse(readFileSync(dayCachePath(stateDirectory), "utf8")) as DayCacheFile);
  return read.ok && typeof read.value?.days === "object" ? read.value : {};
}

/** The entries of the cache of `stateDirectory` still to read again, each as {@link entryName} names it. */
export function loadStaleEntries(stateDirectory: string): Set<string> {
  const file = fileIn(stateDirectory);
  return new Set(file.stale ?? Object.entries(file.days ?? {}).flatMap(([day, byRepository]) => Object.keys(byRepository).map((repository) => entryName(day, repository))));
}

/** The name of the entry of `day` and `repository`. PURE. */
export const entryName = (day: string, repository: string): string => `${day} ${repository}`;

/** Write `days` whole under `stateDirectory`, with the `stale` entries, without those more than {@link DAYS_KEPT} days before `now`. A write that fails costs only reading those days again. */
export function saveDayCache(stateDirectory: string, { days, stale }: HeldDays, now: number): void {
  const oldest = new Date(now - DAYS_KEPT * DAY_MS).toISOString().slice(0, 10);
  const kept = Object.fromEntries(Object.entries(days).filter(([day]) => day >= oldest));
  attempt(() => {
    const path = dayCachePath(stateDirectory);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.next`, JSON.stringify({ days: kept, stale: [...stale].filter((name) => name >= oldest) }));
    renameSync(`${path}.next`, path);
  });
}
