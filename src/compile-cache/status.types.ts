import type { Figure } from "./figures.types.ts";

/** The last run of the timer: what the next one reads to know whether to start. */
export type TimerPass = Readonly<{ endedAt: string; complete: boolean; removed: number }>;

/** The latest used folder that was set aside: its name before the rename, when, and the size its index had. */
export type LastSetAside = Readonly<{ folder: string; at: string; indexBytes: number }>;

/**
 * `removed` is what this run took, `waiting` the part of the pile that only the permission lets go, and `left` every other entry still there. An incomplete run counted only what it reached,
 * so its figures are "at least". `bytesEstimated`: a folder counted whole is sized from 1 entry in 200.
 */
export type CompileCacheStatus = Readonly<{
  firstRunAt: string;
  startedAt?: string;
  endedAt?: string;
  complete?: boolean;
  removed?: Figure;
  left?: Figure;
  waiting?: Figure;
  bytesEstimated?: boolean;
  lastTimerPass?: TimerPass;
  lastSetAside?: LastSetAside;
}>;

/** The status file as the board serves it (`GET /api/host`), with whether the pile may be cleared. */
export type CompileCacheRead = Readonly<{ clearingAllowed: boolean }> & (Readonly<{ kind: "absent" }> | Readonly<{ kind: "unreadable"; why: string }> | Readonly<{ kind: "status"; status: CompileCacheStatus }>);
