// @ts-check
/**
 * Reading the outcome of a migration pass (A11-302): each entry is held to the rules a plan section is.
 */
import { evidenceRefusal } from "../checks.ts";
import { plannedFrom } from "../plan-section/field-rules.ts";
import type { MigrationEntry } from "../verify.types.ts";

const FIELD_NAMES = ["runner", "escalation", "observe", "pass", "window", "evidence"] as const;

/**
 * The entries of a migration pass's outcome (`{ "kind": "migrated", "checks": [ ... ] }`), each held to the rules of a plan's `${AFTER_MERGE_CHECKS_HEADING}` section: a runner of `board` (with its observe spec, pass and window), `agent` or `person` (with
 * an escalation item), or `superseded` with a reason. A bad entry refuses the whole outcome, naming it, so the run writes it again. PURE.
 * @param outcome the outcome as the pass wrote it, parsed
 */
export function migrationOf(outcome: Readonly<Record<string, unknown>>): MigrationEntry[] | string {
  const { checks } = outcome;
  if (!Array.isArray(checks) || checks.length === 0) return "a migrated outcome lists its checks: { \"kind\": \"migrated\", \"checks\": [ { \"id\": \"A11-12#1\", \"runner\": \"board\", ... } ] }";
  return entriesFrom(checks, 0);
}

/**
 * The entries of a migration pass's outcome from `index` on, in order, or the first refusal. PURE.
 * @param checks the entries as the pass wrote them
 * @param index the position of the first entry to read
 */
function entriesFrom(checks: readonly unknown[], index: number): MigrationEntry[] | string {
  if (index === checks.length) return [];
  const entry = entryOf(checks[index], index);
  if (typeof entry === "string") return entry;
  const rest = entriesFrom(checks, index + 1);
  return typeof rest === "string" ? rest : [entry, ...rest];
}

/**
 * One entry of the pass's outcome, read: its fields as a plan section writes them, held to the same rules (`plannedFrom`), or `superseded` with its reason. PURE.
 * @param raw the entry as the pass wrote it
 * @param index where the entry stands in the outcome, from 0
 */
function entryOf(raw: unknown, index: number): MigrationEntry | string {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return `entry ${index + 1} is not an object`;
  const entry = raw as Readonly<Record<string, unknown>>;
  const id = entry.id;
  if (typeof id !== "string" || !/^[A-Za-z][A-Za-z0-9]*-\d+#[1-9]\d*$/.test(id)) return `entry ${index + 1} has no check id such as A11-12#1`;
  if (entry.runner === "superseded") return supersededEntry(id, entry.reason);
  const fields = fieldsOf(id, entry);
  if (typeof fields === "string") return fields;
  const planned = plannedFrom(id, fields);
  return typeof planned === "string" ? planned : { id, planned };
}

/**
 * A check the pass marks superseded, with its reason, or the refusal of the reason. PURE.
 * @param id the check's id
 * @param reason the reason as the pass wrote it
 */
function supersededEntry(id: string, reason: unknown): MigrationEntry | string {
  const text = typeof reason === "string" ? reason : "";
  const refusal = evidenceRefusal(text);
  return refusal === null ? { id, superseded: text.trim() } : `${id} is superseded and its reason is refused: ${refusal}`;
}

/**
 * The plan fields of an entry, each a string, or the first field that is not one. PURE.
 * @param id the check's id
 * @param entry the entry as the pass wrote it
 */
function fieldsOf(id: string, entry: Readonly<Record<string, unknown>>): Map<string, string> | string {
  const bad = FIELD_NAMES.find((name) => entry[name] !== undefined && typeof entry[name] !== "string");
  if (bad !== undefined) return `${id}: ${bad} must be a string`;
  const fields = new Map<string, string>();
  for (const name of FIELD_NAMES) setIfPresent(fields, name, entry[name]);
  return fields;
}

/**
 * Sets a field when the entry gives it a string.
 * @param fields the fields being read
 * @param name the field's name
 * @param value the field as the entry wrote it
 */
function setIfPresent(fields: Map<string, string>, name: string, value: unknown): void {
  if (typeof value === "string") fields.set(name, value);
}
