import { delayText, minuteText } from "../../../src/ticket-mode/board-load/words.ts";
import type { HealthFigures } from "../../../src/ticket-mode/instance-health/health-figures.types.ts";
import { healthFlags, SERVICE_WORDS } from "../../../src/ticket-mode/instance-health/health-flags.ts";
import type { LoopHealth, LoopLine } from "./loop-line.types.ts";

/** At this p99, in ms, the line warns: the after-merge target of A11-282. */
export const WARN_MS = 100;

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

const PARTS = [["Requests", "requests"], ["Board", "board"], ["Page", "page"]] as const;

/**
 * The loop line (A11-282): the p99 of the loop that answers requests (the request thread, or the board loop on an instance that has none), warning at WARN_MS, with every reading
 * in its tooltip. Null when the instance gave no reading, so nothing is drawn: before the first read, on an instance with no `/api/health`, or when the read failed. PURE.
 * @param health the readings the two `/api/health` reads gave, each part only when it was read.
 */
export function loopLine(health: LoopHealth): LoopLine | null {
  const shown = health.requests ?? health.board;
  if (shown === undefined) return null;
  const flags = healthFlags(health.figures ?? null, health.watchdog ?? null).map((flag) => flag.text);
  const isWarn = shown.p99Ms >= WARN_MS;
  const text = `Loop p99 ${delayText(shown.p99Ms)}${isWarn ? ": background work is holding the board" : ""}`;
  const title = PARTS.map(([label, part]) => {
    const reading = health[part];
    return reading === undefined ? null : `${label} p50 ${delayText(reading.p50Ms)} / p99 ${delayText(reading.p99Ms)} / max ${delayText(reading.maxMs)}`;
  }).filter((part) => part !== null).join(", ");
  return { text, warn: isWarn, title, details: [...(health.figures === undefined ? [] : figureDetails(health.figures)), ...(health.load === undefined ? [] : [minuteText(health.load)])], flags };
}

/**
 * The figures as short lines: the loop over a minute and an hour with the holds, the failed calls, and the runs and the fill passes. PURE.
 * @param figures the rolling figures the instance reports.
 */
export function figureDetails(figures: HealthFigures): readonly string[] {
  const { loop, syncHolds, calls, outsideCalls, runs, fill } = figures;
  const failing = (Object.keys(SERVICE_WORDS) as (keyof typeof SERVICE_WORDS)[]).map((service) => `${SERVICE_WORDS[service]} ${calls[service].failuresPer100}`).join(", ");
  const early = fill.lastEarlyReturn === null ? "" : `; its last pass returned early: ${fill.lastEarlyReturn.reason}`;
  return [
    `Loop p50/p99: ${delayText(loop.lastMinute.p50Ms)} / ${delayText(loop.lastMinute.p99Ms)} over 1 min, ${delayText(loop.lastHour.p50Ms)} / ${delayText(loop.lastHour.p99Ms)} over 1 h; ${plural(syncHolds.lastHour, "hold", "holds")} an hour`,
    `Failed calls per 100: ${outsideCalls.failuresPer100} (${failing})`,
    `Last run start ${runs.sinceLastStartMs === null ? "never" : `${ageText(runs.sinceLastStartMs)} ago`}; ${plural(runs.startable, "startable run", "startable runs")}, ${plural(runs.freeSlots, "free slot", "free slots")}; last fill ${fill.sinceLastCompletedMs === null ? "not yet" : `${ageText(fill.sinceLastCompletedMs)} ago`}${early}`,
  ];
}

/**
 * A time since, as the details say it: seconds below a minute, whole minutes below an hour, hours with one decimal place from an hour up. PURE.
 * @param ms the time since, in milliseconds.
 */
export function ageText(ms: number): string {
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`;
  return ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`;
}
