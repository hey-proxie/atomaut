// @ts-check
/**
 * Applying a migration pass's answers to the checks file.
 */
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { type CheckRecord, type ChecksFile, closeCheck } from "../checks.ts";
import type { PlannedCheck } from "../checks.types.ts";
import { isUnmigrated } from "../checks/standing.ts";
import type { MigrationEntry } from "../verify.types.ts";

/**
 * The file with each of the checks `ids` that is still unmigrated given to an agent: the pass did not answer it, and a check must not stay on a runner that no longer exists. PURE.
 * @param file the checks file
 * @param ids the ids of the checks the pass did not answer
 * @param now the time, in ms
 */
export function giveToAgent(file: ChecksFile, ids: readonly string[], now: number): ChecksFile {
  const entries = ids.filter((id) => file.checks[id] !== undefined).map((id): MigrationEntry => ({ id, planned: { line: file.checks[id].line, runner: "agent" as const, evidence: file.checks[id].evidence ?? "do what the line says and quote what you saw" } }));
  return applyMigration(file, entries, now);
}

/**
 * The file with each answered check of the pass rewritten or closed superseded (by the board, with the pass's reason). A check already closed, or already migrated, stays as it was. PURE.
 * @param file the checks file
 * @param entries the checks the pass answered
 * @param now the time, in ms
 */
export function applyMigration(file: ChecksFile, entries: readonly MigrationEntry[], now: number): ChecksFile {
  let next = file;
  for (const entry of entries) next = applyEntry(next, entry, now);
  return next;
}

/**
 * The file with one answered check of the pass applied: rewritten, or closed superseded. A check already closed or migrated stays as it was. PURE.
 * @param file the checks file
 * @param entry the check the pass answered
 * @param now the time, in ms
 */
function applyEntry(file: ChecksFile, entry: MigrationEntry, now: number): ChecksFile {
  const check = file.checks[entry.id];
  if (check === undefined || !isUnmigrated(check)) return file;
  if ("superseded" in entry) {
    const closed = closeCheck({ checks: { ...file.checks, [entry.id]: { ...check, migrated: { from: check.runner, at: now } } } }, entry.id, { request: { result: "superseded", evidence: entry.superseded, by: "board" }, now });
    return closed.ok ? closed.file : file;
  }
  return { checks: { ...file.checks, [entry.id]: rewritten(check, entry.planned, now) } };
}

/**
 * The check rewritten as the pass says: its new runner, escalation item, watch (begun at `now`) and evidence, with what it was recorded as. Whatever the old runner had sent or marked overdue is cleared. PURE.
 * @param check the check as it stands
 * @param planned the check as the pass planned it
 * @param now the time, in ms
 */
function rewritten(check: CheckRecord, planned: PlannedCheck, now: number): CheckRecord {
  const kept = withoutKeys(check, "sentAt", "overdueAt", "handedOff", "observe", "escalation");
  return { ...kept, runner: planned.runner, ...(planned.escalation !== undefined && { escalation: planned.escalation }), ...(planned.observe !== undefined && { observe: { spec: planned.observe, from: now } }),
    ...(planned.window !== undefined && { windowMs: planned.window }), evidence: planned.evidence, migrated: { from: check.runner, at: now } };
}

/**
 * The open checks that still need the migration, oldest first: on the retired session runner, or a person's with no item of the escalation list. PURE.
 * @param file the checks file
 */
export const unmigratedChecks = (file: ChecksFile): CheckRecord[] => Object.values(file.checks).filter(isUnmigrated).toSorted((a, b) => a.listedAt - b.listedAt);
