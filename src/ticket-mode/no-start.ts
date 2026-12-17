import type { RunFigures } from "./health-figures.ts";

/** Queued runs could start and nothing has started for this long, in ms. */
export const NO_START_MS = 10 * 60_000;

/**
 * How long the current stall in starting of `runs` has lasted, in ms, or null when there is none (HEY-49). The watchdog and the board's record of stalls share it, so they cannot disagree on what a stall is. It is the least of the
 * time since a run last started, the time since a run became startable (`runs.startableForMs`) and the instance's `uptimeMs`: a start ends a stall, a run that becomes startable begins a new one, and a young instance has not
 * failed yet. A run held behind a blocker is not startable, so the time it waits is no stall; this read as one on 2026-10-30 09:05. There is none when `runs.startable` or `runs.freeSlots` is 0 (`runFiguresOf` gives a
 * board that holds starts on purpose `startable` 0). An instance from before `startableForMs` does not send it, and the stall is then the time since the last start. PURE.
 */
export function noStartForMs(runs: RunFigures, uptimeMs?: number): number | null {
  if (runs.startable <= 0 || runs.freeSlots <= 0) return null;
  return Math.min(runs.sinceLastStartMs ?? Infinity, runs.startableForMs ?? Infinity, uptimeMs ?? Infinity);
}
