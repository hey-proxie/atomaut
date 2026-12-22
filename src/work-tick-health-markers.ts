/**
 * Split out of `src/work-tick-health.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: TICK_OVERRAN, percentile, processAlive, refusalLine, writeJsonWhole, writeStartMarker. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * The cause the killed-tick order carries. The order spells it as a LITERAL (`cause: "tick-overran"`) because `worker-profile.test.ts` finds the causes a file
 * emits by that text, and a constant it cannot read. A slow tick carries no order (agent-org#1208), so `TICK_KILLED` is the cause's one subject that wakes.
 */
export const TICK_OVERRAN = "tick-overran";

/**
 * Written whole through a rename, so a reader sees the marker before a phase boundary or after it and never half of one (agent-org#1542).
 * @param path @param {{ at: number, pid: number, phase?: string, phaseAt?: number }} marker
 */
export function writeStartMarker(path: string, marker: { at: number; pid: number; phase?: string; phaseAt?: number; }) {
  writeJsonWhole(path, marker);
}

/** Writes a value as JSON whole through a rename, so a reader never sees half of it. @param {string} path @param {unknown} value */
export function writeJsonWhole(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value)}\n`);
  renameSync(temporary, path);
}

/** @param pid @returns {boolean} */
export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Nearest-rank percentile of an ASCENDING list: the smallest value with at least `percent` percent of the list at or below it. `null` for an empty list, never 0.
 * @param ascending @param {number} percent 0..100
 */
export function percentile(ascending: number[], percent: number): number | null {
  if (ascending.length === 0) return null;
  return ascending[Math.max(0, Math.ceil((percent / 100) * ascending.length) - 1)];
}

/**
 * The first line of a refused write: its stderr when it has one, else its message. What the retry says happened.
 * @param error what the write threw
 * @returns the first line
 */
export function refusalLine(error: unknown): string {
  return String((error as any)?.stderr ?? "").trim().split("\n")[0] || String((error as Error)?.message ?? error).split("\n")[0];
}
