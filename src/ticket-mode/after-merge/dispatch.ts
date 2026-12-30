// @ts-check
import { escalationItem } from "../decisions/escalation.ts";
import type { EscalationItem } from "../decisions/escalation.types.ts";
import type { CheckRecord, ChecksFile } from "./checks.ts";
import type { CheckChange } from "./dispatch.types.ts";
import { isParked } from "./due/park.ts";
import { openWatchOf } from "./observe/event-checks.ts";
import { isWindowed, windowEnd } from "./observe/watch-model.ts";
import type { Watch } from "./observe/watch-model.types.ts";

/** How long an open check waits on its runner before it is marked overdue or handed on. */
export const OVERDUE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The escalation item an open check waits on the person for, under Needs you: the one a person check's plan names. Undefined for any other check, for an id that is not on the list, and while the person has parked it (HEY-493). PURE.
 * A person's session runs none of the checks; it may read them on the ticket's Run detail, as anyone can.
 * @param check the check to look at
 * @param now the current time, in milliseconds
 */
export const personItemOf = (check: CheckRecord, now: number): EscalationItem | undefined =>
  (check.state === "open" && check.runner === "person" && !isParked(check, now) ? escalationItem(check.escalation) : undefined);

/**
 * Whether an open check waits on the person under Needs you. PURE.
 * @param check the check to look at
 * @param now the current time, in milliseconds
 */
export const isWaitingOnPerson = (check: CheckRecord, now: number): boolean => personItemOf(check, now) !== undefined;

/** The file with `sentAt` set to `now` on every check the sweep shows under Needs you for the first time. Returns `file` itself when every one was shown already. PURE. */
export const markShownToPerson = (file: ChecksFile, now: number): ChecksFile =>
  withChanged(file, (check) => (isWaitingOnPerson(check, now) && check.sentAt === undefined ? { ...check, sentAt: now } : null));

/** The checks in `file` that `change` gives a new record, merged over it; `file` itself when it gives none. */
function withChanged(file: ChecksFile, change: CheckChange): ChecksFile {
  const changed = Object.values(file.checks).flatMap((check) => change(check) ?? []);
  return changed.length === 0 ? file : { checks: { ...file.checks, ...Object.fromEntries(changed.map((check) => [check.id, check])) } };
}

/**
 * Whether an open Needs-you check that was never overdue has waited {@link OVERDUE_MS} on the person by `now`. PURE.
 * @param check the check to look at
 * @param now the current time, in milliseconds
 */
const isNewlyOverdue = (check: CheckRecord, now: number): boolean => isWaitingOnPerson(check, now) && check.overdueAt === undefined && check.sentAt !== undefined && now - check.sentAt >= OVERDUE_MS;

/** The file with every Needs-you check that has waited {@link OVERDUE_MS} on the person, and was never overdue, marked overdue at `now`. Returns `file` itself when none falls overdue. PURE. */
export const markOverdue = (file: ChecksFile, now: number): ChecksFile => withChanged(file, (check) => (isNewlyOverdue(check, now) ? { ...check, overdueAt: now } : null));

/**
 * The file with every open `board` check that watches an event that has to happen (the first four specs), and has watched {@link OVERDUE_MS} without seeing it, handed to an agent (A11-302): the verifier run does what the line says,
 * since the board cannot say it did not happen. A windowed check decides its own handoff when its window closes (`watchWindows`). Returns `file` itself when none is handed on. PURE.
 * So a check that waits on no one cannot exist.
 * @param file the checks to look at
 * @param now the current time, in milliseconds
 */
export function handOverdueToAgent(file: ChecksFile, now: number): ChecksFile {
  return withChanged(file, (check) => {
    const watch = eventWatchOf(check);
    if (watch === null || now < windowEnd(watch)) return null;
    return { ...check, runner: "agent", handedOff: `the board watched for ${watch.spec.kind} for 7 days and did not see it` };
  });
}

/**
 * The watch of an open `board` check that watches an event that has to happen (the first four specs), or null for any other check. PURE.
 * @param check the check to look at
 */
function eventWatchOf(check: CheckRecord): Watch | null {
  const watch = openWatchOf(check);
  return watch === null || isWindowed(watch.spec) ? null : watch;
}
