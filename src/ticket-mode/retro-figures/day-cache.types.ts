import type { MergedPull } from "../../plugins/contracts/code-host-merged-pulls.types.ts";

/** By day (`2026-12-25`), then by repository. */
export type DayCache = Record<string, Record<string, readonly MergedPull[]>>;

/** The file as written. */
export type DayCacheFile = Readonly<{ days?: DayCache; stale?: readonly string[] }>;

/** The cache as a reading holds it: the `days`, and the names of the `stale` entries, each dropped once read again. */
export type HeldDays = Readonly<{ days: DayCache; stale: Set<string> }>;
