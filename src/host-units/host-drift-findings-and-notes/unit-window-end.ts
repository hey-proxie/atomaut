/**
 * How a timer's window ended on purpose: the stop row of the window's record, and whether the window was armed again after that stop.
 */
import { readFileSync } from "node:fs";
import { stateEntryPath } from "../../host/host-config.ts";
import { execCommands, shippedUnitText, textOf, type ShippedDependencies } from "../shipped-unit-texts-and-declarations.ts";
import type { WindowEnd } from "./index.types.ts";
import type { WindowEndDependencies } from "./unit-window-end.types.ts";

/** The marker `shadow-window.ts --arm` creates, by name; `shadow-reads.ts` owns the constant and this file does not import it (its closure is the candidate's). */
const SHADOW_WINDOW_MARKER_NAME = "shadow-window-open";

/**
 * THE END A TIMER WAS DESIGNED TO COME TO (#2971), read from the window's own record rather than from the timer's name.
 *
 * `a11ign-shadow-window.timer` disables ITSELF (`shadow-window.ts`'s `endWindow`) after appending a `stop` row to the diff record its
 * service names with `--record=`, and `disable --now` is also how it is kept stopped on purpose. Reading that as `NOT ENABLED` woke
 * `orchestrator` every tick and offered `host:install` (`enable --now`) as the remedy for a timer somebody stopped.
 *
 * NO FALLBACK AND NO NAME (chairman, 2026-09-24): the record is found through the timer's `Requires=` service and that service's
 * `ExecStart`, so a timer that names no record is never excused, and a window that is armed again is seen again -- a marker whose T0 is
 * LATER than the stop means the stop is history. `null` is "not ended", and also "could not tell": an unreadable or unparsable record or
 * marker keeps the finding, because excusing a timer on a reading nobody could make is the substitution this file warns about.
 * Only a timer can end itself on purpose: a listener that is off is off by accident or by deleting its key.
 * @param unit the timer's unit name
 * @param dependencies the shipped units, and the `read` and `markerPath` the window is read through
 */
export function windowEnd(unit: string, dependencies: WindowEndDependencies = {}): WindowEnd | null {
  const { read = readFileSync, markerPath = stateEntryPath(SHADOW_WINDOW_MARKER_NAME) } = dependencies;
  const recordPath = windowRecordPath(unit, dependencies);
  const recordText = recordPath === null ? null : textOf(recordPath, read);
  const stop = recordText === null ? null : lastStopRow(recordText);
  if (stop === null) return null;
  const markerText = textOf(markerPath, read);
  if (markerText === null) return stop;
  const t0 = Date.parse(parsedOrNull(markerText)?.t0);
  return Number.isNaN(t0) || t0 > Date.parse(stop.at) ? null : stop;
}

/** @param text @returns {any} the parsed JSON, or null when it is not JSON */
function parsedOrNull(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * The LAST `stop` row of a JSONL record, or null when there is none or a line is not JSON (a record that cannot be counted is not read).
 * @param text the JSONL record's text
 */
function lastStopRow(text: string): WindowEnd | null {
  const rows = text.split("\n").filter((line) => line.trim() !== "").map(parsedOrNull);
  if (rows.includes(null)) return null;
  const stop = rows.findLast((row) => row?.kind === "stop");
  return stop === undefined || Number.isNaN(Date.parse(stop.at)) ? null
    : { cause: String(stop.cause), ticks: Number(stop.ticks), at: String(stop.at) };
}

/**
 * The `--record=` of the service a timer `Requires=`, or null when the unit is no timer or names none.
 * @param unit the timer's unit name
 * @param dependencies the shipped units, from which the service's text is read
 */
function windowRecordPath(unit: string, dependencies: ShippedDependencies): string | null {
  if (!unit.endsWith(".timer")) return null;
  const service = /^Requires\s*=\s*(\S+\.service)\s*$/m.exec(String(shippedUnitText(unit, dependencies) ?? ""))?.[1];
  if (service === undefined) return null;
  const serviceText = String(shippedUnitText(service, dependencies) ?? "");
  return /--record=(\S+)/.exec(execCommands(serviceText).join("\n"))?.[1] ?? null;
}
