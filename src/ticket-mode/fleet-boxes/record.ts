// @ts-check
/**
 * The control plane's box record as `fleet status --json` carries it (A11-733, read by HEY-209): `boxAlerts`, a list of `{ box, condition, since }`. The control plane has applied its thresholds (24 h unreachable, 2 h off the build); the
 * board lists every entry. The whole reading of the shape is here, so a renamed field is a change to this file alone.
 */
import { parsedStatus } from "../wait-on/wait-read.ts";

/** Why a box is listed: the control plane cannot reach it, or it is ready but off the fleet's build. */
export type BoxCondition = "unreachable" | "off-build";

/** One box the record lists: its name, why, and since when (ms). */
export type BoxAlert = Readonly<{ box: string; condition: BoxCondition; since: number }>;

/** What a read of the record found: the entries that read, and a line naming each that was malformed. */
export type BoxRecord = Readonly<{ alerts: readonly BoxAlert[]; skipped: readonly string[] }>;

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

const boxOf = (value: unknown): string | null => {
  if (typeof value === "string") return value.trim() === "" ? null : value.trim();
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? String(value) : null;
};

const sinceOf = (value: unknown): number | null => {
  const ms = typeof value === "string" ? Date.parse(value) : value;
  return typeof ms === "number" && Number.isFinite(ms) && ms >= 0 ? ms : null;
};

const conditionOf = (value: unknown): BoxCondition | null => (value === "unreachable" || value === "off-build" ? value : null);

/** `text` as the fleet's status, read for its `boxAlerts`: `"not-json"` when it holds no JSON object, and `"no-box-alerts"` when the object has no `boxAlerts` list. PURE. */
export function boxRecordOf(text: string): BoxRecord | "not-json" | "no-box-alerts" {
  const status = parsedStatus(text);
  if (!isObject(status)) return "not-json";
  return Array.isArray(status.boxAlerts) ? recordOf(status.boxAlerts) : "no-box-alerts";
}

/** The `entries` of a `boxAlerts` list, read: each that is of the shape, and a line for each that is not. PURE. */
function recordOf(entries: readonly unknown[]): BoxRecord {
  const read = entries.map((entry) => ({ entry, alert: alertOf(entry) }));
  return { alerts: read.flatMap(({ alert }) => (alert === null ? [] : [alert])), skipped: read.filter(({ alert }) => alert === null).map(({ entry }) => JSON.stringify(entry)) };
}

/** `entry` as a {@link BoxAlert}, or null when its box, its condition or its start is missing or not of the shape. PURE. */
function alertOf(entry: unknown): BoxAlert | null {
  if (!isObject(entry)) return null;
  const box = boxOf(entry.box);
  const condition = conditionOf(entry.condition);
  const since = sinceOf(entry.since);
  return box === null || condition === null || since === null ? null : { box, condition, since };
}
