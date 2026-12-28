/**
 * `tickets/retro-days.json` (HEY-440): the merged pull requests of each day that ended more than 24 hours ago, which no longer change, so that they are read once. Kept {@link DAYS_KEPT} days.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { attempt } from "../../lib/attempt.ts";
import type { DayCache, DayCacheFile } from "./day-cache.types.ts";
import { DAY_MS, DAYS_KEPT } from "./record.ts";

export const dayCachePath = (stateDirectory: string): string => join(stateDirectory, "tickets", "retro-days.json");

/** The cache of `stateDirectory`; empty when there is none or it cannot be read, since everything in it can be read again. */
export function loadDayCache(stateDirectory: string): DayCache {
  const read = attempt(() => JSON.parse(readFileSync(dayCachePath(stateDirectory), "utf8")) as DayCacheFile);
  return read.ok && typeof read.value?.days === "object" ? read.value.days : {};
}

/** Write `days` whole under `stateDirectory`, without those more than {@link DAYS_KEPT} days before `now`. A write that fails costs only reading those days again. */
export function saveDayCache(stateDirectory: string, days: DayCache, now: number): void {
  const oldest = new Date(now - DAYS_KEPT * DAY_MS).toISOString().slice(0, 10);
  const kept = Object.fromEntries(Object.entries(days).filter(([day]) => day >= oldest));
  attempt(() => {
    const path = dayCachePath(stateDirectory);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.next`, JSON.stringify({ days: kept }));
    renameSync(`${path}.next`, path);
  });
}
