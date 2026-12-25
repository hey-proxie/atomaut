/**
 * The failure ledger's counts for the report: the spec lint's refusals, the emergency-priority uses and misuses, each read from the ledger's entries in the window.
 */
import { attempt } from "../lib/attempt.ts";
import { EMERGENCY_PRIORITY_NOT_HONOURED_KIND, EMERGENCY_PRIORITY_USED_KIND, SPEC_LINT_REFUSED_KIND, parseFailureLedger } from "../failures/failure-ledger.ts";
import type { FailureEntry } from "../failures/failure-ledger.types.ts";
import { UNNAMED_FIELD } from "../specs/spec-lint.ts";

/** The spec lint's refusals in a window (agent-org#1017): the DISTINCT rows, and the lines by field. A line's ref is `#<row> <field> <rule>`. */
type SpecLintRefusalReading = { rows: number; total: number; byField: Record<string, number> };

/**
 * The report's line beside the underspecified-stops line. `null` is `unknown`, never `0`.
 * @param reading the spec lint's refusals in the window, or null when the ledger was not read
 */
export function specLintRefusedLines(reading: SpecLintRefusalReading | null | undefined): string[] {
  const label = "- Rows refused by the spec lint (24h)";
  if (reading === null || reading === undefined) return [`${label}: unknown (the failure ledger could not be read)`];
  if (reading.total === 0) return [`${label}: 0`];
  const counts = Object.entries(reading.byField).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([field, count]) => `${field} ${count}`).join(", ");
  return [`${label}: ${reading.rows} ${reading.rows === 1 ? "row" : "rows"} (${reading.total} ${reading.total === 1 ? "finding" : "findings"} refused: ${counts})`];
}

/**
 * The emergency-priority lines in a window (a11ign#5032, agent-org#990): `emergency-priority-used` is a label the gate HONOURED and
 * `emergency-priority-not-honoured` is a misuse. The gate writes one line per row and incident, so a DISTINCT ref is one use or one misuse, however many lines carry it.
 */
type EmergencyPriorityReading = { used: number; notHonoured: number };

/**
 * The two emergency-priority lines beside the spec-lint line. `null` is `unknown`, never `0`.
 * @param reading the honoured and misused counts in the window, or null when the ledger was not read
 */
export function emergencyPriorityLines(reading: EmergencyPriorityReading | null | undefined): string[] {
  const unknown = "unknown (the failure ledger could not be read)";
  if (reading === null || reading === undefined) return [`- Emergency-priority honoured uses (24h): ${unknown}`, `- Emergency-priority misuses (24h): ${unknown}`];
  return [`- Emergency-priority honoured uses (24h): ${reading.used}`, `- Emergency-priority misuses (24h): ${reading.notHonoured}`];
}

/** @param text @returns {FailureEntry[] | null} `null` when the ledger was not read or a line of it does not parse: a ledger read wrong is not a count */
export function parsedFailureLedger(text: string | null | undefined): FailureEntry[] | null {
  if (text === null || text === undefined) return null;
  const parsed = attempt(() => parseFailureLedger(text));
  return parsed.ok ? parsed.value : null;
}

/**
 * @param entries the failure ledger's entries, or null when it was not read
 * @param window the window the refusals must fall in
 * @param window.since the window's start, in epoch ms
 * @param window.until the window's end, in epoch ms
 * @returns `null` when the ledger was not read or does not parse: a refusal count nobody could read is not a quiet day
 */
export function specLintRefusalsOf(entries: FailureEntry[] | null, { since, until }: { since: number; until: number; }): SpecLintRefusalReading | null {
  if (entries === null) return null;
  const refusals = entries.filter((entry) => entry.classKey === SPEC_LINT_REFUSED_KIND && entry.at >= since && entry.at <= until);
  const byField: Record<string, number> = {};
  for (const { ref } of refusals) {
    const field = ref.split(" ")[1] ?? UNNAMED_FIELD;
    byField[field] = (byField[field] ?? 0) + 1;
  }
  return { rows: new Set(refusals.map(({ ref }) => ref.split(" ")[0])).size, total: refusals.length, byField };
}

/**
 * @param entries the failure ledger's entries, or null when it was not read
 * @param window the window the lines must fall in
 * @param window.since the window's start, in epoch ms
 * @param window.until the window's end, in epoch ms
 * @returns `null` when the ledger was not read or does not parse: a count nobody could read is not a quiet day
 */
export function emergencyPriorityOf(entries: FailureEntry[] | null, { since, until }: { since: number; until: number; }): EmergencyPriorityReading | null {
  if (entries === null) return null;
  const inWindow = entries.filter((entry) => entry.at >= since && entry.at <= until);
  const distinctRefs = (classKey: string) => new Set(inWindow.filter((entry) => entry.classKey === classKey).map(({ ref }) => ref)).size;
  return { used: distinctRefs(EMERGENCY_PRIORITY_USED_KIND), notHonoured: distinctRefs(EMERGENCY_PRIORITY_NOT_HONOURED_KIND) };
}
