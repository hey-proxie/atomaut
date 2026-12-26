import type { Repository, doraReport, readDora, readRepository } from "../readings/dora.ts";

/** The inputs of `cachedDora`: the state folder, the time of the tick, and how the day's reading is read. */
export type CachedDoraInput = { stateDir: string; now: number; read?: (now: number) => ReturnType<typeof readDora> | null; };

/** The inputs of `resumableDora`: the state folder, the time of the tick, the repositories, how each is read, and the budget. */
export type ResumableDoraInput = { stateDir: string; now: number; repositories?: Parameters<typeof readRepository>[0]["repository"][]; readOne?: typeof readRepository; budgetMs?: number; clock?: () => number; };

/** What `resumableDora` gives: the whole report when every repository is read, or how far the tick got. */
export type ResumableDoraResult = { complete: true; report: ReturnType<typeof doraReport>; } | { complete: false; read: number; of: number; readThisTick: number; elapsedMs: number; };

/** The inputs of `readAndKeep`: one repository, read at the time `readAt`, and the readings kept so far. */
export type ReadAndKeepInput = { stateDir: string; now: number; readAt: number; readings: Record<string, any>; repository: Repository; readOne: typeof readRepository; };

/** What the cache holds for a date: the `now` the first repository was read at, and each repository's reading by name. */
export type KeptReadings = { now: number | null; readings: Record<string, any>; };
