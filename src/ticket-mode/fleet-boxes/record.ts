// @ts-check
/**
 * The control plane's box record as `fleet status --json` carries it (A11-733, read by HEY-209): `boxAlerts`, a list of `{ box, condition, since }`. The control plane has applied its thresholds (24 h unreachable, 2 h off the build); the
 * board lists every entry. The whole reading of the shape is here, so a renamed field is a change to this file alone.
 */
import { parsedStatus } from "../wait-on/wait-read.ts";
import type { BoxAlert, BoxCondition, BoxRecord, CheckFinding } from "./record.types.ts";

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

const boxOf = (value: unknown): string | null => {
  if (typeof value === "string") return value.trim() === "" ? null : value.trim();
  // eslint-disable-next-line unicorn/prefer-number-is-safe-integer -- Number.isSafeInteger would also refuse the integers past 2^53 that this read keeps as they are
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? String(value) : null;
};

const sinceOf = (value: unknown): number | null => {
  const ms = typeof value === "string" ? Date.parse(value) : value;
  return typeof ms === "number" && Number.isFinite(ms) && ms >= 0 ? ms : null;
};

const conditionOf = (value: unknown): BoxCondition | null => (value === "unreachable" || value === "off-build" ? value : null);

/** The check that compares each box's build with the fleet's: its `off-build` means what it says. */
const BUILD_SWEEP = "sweep";
/** The most of a check's words that is listed. */
const REASON_MAX = 200;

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
  if (box === null || condition === null || since === null) return null;
  const finding = findingOf(entry);
  return { box, condition, since, ...(finding === null ? {} : { finding }) };
}

/** The finding `entry` carries, or null when the build sweep listed it, or when it names no check or gives no words. PURE. */
function findingOf(entry: Record<string, unknown>): CheckFinding | null {
  const { check, reason } = entry;
  if (typeof check !== "string" || typeof reason !== "string" || check === BUILD_SWEEP) return null;
  const words = reason.replaceAll(/\s+/g, " ").trim().slice(0, REASON_MAX);
  return words === "" || check.trim() === "" ? null : { check: check.trim(), reason: words };
}
