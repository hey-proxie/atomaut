/** How a run log is shown: an event as a line, and the log as a list that a too-large answer trims. */
import type { RunEvent } from "../../ticket-mode/queue/run-log.types.ts";
import { oneLine } from "../cap.ts";
import type { TrimmableList } from "../cap.types.ts";
import type { StepLike } from "./run-log-lines.types.ts";

/**
 * The trimmable run log at `path` of a run's record: oldest first, read again by `run_log` up to the newest event dropped.
 * @param key the run's key
 */
export function runLogList(key: string, path: readonly string[]): TrimmableList {
  return {
    path, drop: "front",
    get: (dropped) => {
      const until = newestAt(dropped);
      return Number.isFinite(until) ? `run_log with key: "${key}", detail: true and until: "${new Date(until).toISOString()}"` : `run_log with key: "${key}" and an earlier since`;
    },
  };
}

/**
 * The latest time (ms) of the run-log events `dropped` holds, or -Infinity when none has a time. PURE.
 * @param dropped the events, each with its `at`
 */
function newestAt(dropped: readonly unknown[]): number {
  let latest = -Infinity;
  for (const event of dropped) latest = Math.max(latest, Number((event as RunEvent).at)) || latest;
  return latest;
}

/**
 * A log event as one line: its time, kind and its other fields. PURE.
 * @param event one entry of the run log
 */
export function eventLine(event: RunEvent): string {
  const { at, kind, ...rest } = event as RunEvent & Readonly<Record<string, unknown>>;
  const fields = Object.entries(rest).filter(([, value]) => value !== null && value !== undefined).map(([name, value]) => `${name}=${fieldWords(name, value)}`);
  return oneLine(`${new Date(at).toISOString().slice(0, 16)}Z ${kind}${fields.length === 0 ? "" : ` ${fields.join(" ")}`}`, 160);
}

/** An event field `name` with `value` as a line shows it: a string as it is, the merged `steps` of a removed run by their numbers, anything else as JSON. PURE. */
function fieldWords(name: string, value: unknown): string {
  if (name === "steps" && Array.isArray(value)) return value.map((step: StepLike) => String(step.step)).join(",");
  return typeof value === "string" ? value : JSON.stringify(value);
}
