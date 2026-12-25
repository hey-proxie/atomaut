/**
 * Reads the `Fleet-hold-until:` line of a row body: the instant a capture sequence holds the fleet, and the named workers the hold is scoped to.
 * `waiting-condition.ts` re-exports both, so every importer is unchanged.
 */
import { isCalendarUtc } from "../readings/reading-schedule.ts";

/**
 * The workers a `Fleet-hold-until:` line names, or `[]` when it names none -- `[]` MEANS "the whole
 * fleet", the same default #928 requires of `fleetHoldUntil` itself, so a caller can treat an empty array
 * and an absent list identically without a second branch.
 *
 * A TYPO'D WORKER NAME FAILS THE WHOLE LINE, NOT JUST THE SCOPE, because `FLEET_HOLD_LINE` matches the
 * worker list or nothing at all -- there is no shape where the timestamp parses but a garbled worker list
 * is silently dropped. That matches `fleetHoldUntil`'s own rule for a bad timestamp (a malformed field is
 * not a hold; it fails OPEN) rather than inventing a second, looser failure mode for the half of the line
 * this function reads: a hold that silently reverted to fleet-wide because of a typo would strand the rest
 * of the fleet exactly the way #1839 was filed to stop.
 *
 * NO IMPORT OF THE WORKER-NAME PATTERN `fleet-playbook.mjs` OWNS (`LIMIT_PATTERN`'s atom): this package
 * has no `node_modules` (ADR 0012) and this module is meant to stay a leaf other packages can pull in
 * without dragging `control` along, so the same `a11y-worker-[0-9]{1,3}` shape is inlined here rather than
 * shared. `fleet-playbook.test.ts` pins both against real worker names so the two cannot drift silently.
 *
 * @param body the row's body text
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- null is a body too (a row with none), and a default parameter covers only undefined
export function fleetHoldWorkers(body: string | null | undefined): string[] {
  const match = FLEET_HOLD_LINE.exec(String(body ?? ""));
  if (!match || !isCalendarUtc(match[1])) return [];
  return match[2] ? match[2].split(",") : [];
}

/**
 * `Fleet-hold-until:`'s own line, shared by `fleetHoldUntil` and `fleetHoldWorkers` so the two can never
 * read a different timestamp, or agree on a match the other refuses, from the same body.
 */
const FLEET_HOLD_LINE = /^[ \t]*#{0,6}[ \t]*Fleet-hold-until:[ \t]*(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)(?:[ \t]+(a11y-worker-[0-9]{1,3}(?:,a11y-worker-[0-9]{1,3})*))?[ \t]*$/im;

/**
 * The `Fleet-hold-until:` line, or `null` -- THE FOURTH WAITING CONDITION, AND IT LIVED SOMEWHERE ELSE.
 *
 * IT WAS DECLARED IN `packages/control/src/fleet-playbook.mjs` (#1839), whose own comment calls it "the
 * fourth" of this file's shapes while implementing it a package away. #2005 had already paid for exactly
 * that: `ANSWER_PREFIX` was spelled in `work-gate.ts`, so every OTHER reader of "is this row waiting on
 * something" answered `no` for three days about rows the gate itself was holding. A waiting condition
 * declared in the file that CONSUMES it can only ever be read by that consumer's own code paths, and this
 * module's first line promises it is the ONE reader, imported and never retyped. That promise is only
 * true of conditions declared here. `fleet-playbook.mjs` now imports and re-exports this name, so every
 * existing caller and test is untouched.
 *
 * IT SAYS TWO THINGS, AND ONLY ONE OF THEM WAS EVER WRITTEN DOWN (#2113, `orchestrator`'s reading).
 * Documented, it REFUSES `fleet:deploy`/`fleet:provision` -- a gate on two commands. Used, on five live
 * rows as of 2026-09-23 (#2114, #2160, #37, #1918, #2152), it means "MY CAPTURE SEQUENCE OWNS THE WORKERS
 * UNTIL T", which is a claim on the hardware that no command reads: `evidence:check` skips a busy worker
 * rather than queueing behind it, and nothing consults this field before dispatching into an occupied
 * fleet. Both meanings are real and a reader needs both; a session that knows only the first will read a
 * held row as dispatchable. **AND NO FIFTH FIELD IS MINTED FOR THE SECOND ONE** -- this one already
 * carries a full timestamp because a capture round's window is minutes to hours wide, so a
 * `Worker-hold-until:` beside it would state one fact twice.
 *
 * SECONDS REQUIRED, not optional -- and `Not-before:` now carries the same rule for the same reason
 * (#2113). A timestamp does not compare lexically: `T10:30Z` sorts AFTER `T10:30:15Z` (`Z` > `:`), which
 * would read a later-declared, earlier-expiring hold as still live. Callers compare PARSED time, which
 * removes the trap either way; requiring seconds means a malformed field is refused as a whole rather
 * than half-parsed.
 *
 * A MALFORMED TIMESTAMP IS NOT A HOLD -- it fails OPEN, matching `notBeforeDate`'s rule for a malformed
 * date: a typo must leave the row visible to a human, never hide a live sequence silently.
 *
 * DIGIT-SHAPED IS NOT CALENDAR-VALID -- `isCalendarUtc`, which both fields now share, records why
 * (reviewer, #1841). The direction of that error is what makes it a refusal here: a typo would silently
 * EXTEND a live sequence's window rather than failing open the way this function's own rule requires.
 *
 * NARROWED TO NAMED WORKERS SINCE `ceo`'s #928 RULING (point 2), AND STILL PARSED HERE ONLY. The line may
 * carry an optional trailing, comma-separated worker list -- `Fleet-hold-until: <timestamp>
 * a11y-worker-2,a11y-worker-3` -- read by `fleetHoldWorkers` below, this function's own sibling. A line
 * with no worker list is UNCHANGED: `fleetHoldUntil` still returns just the timestamp, and the row still
 * holds the WHOLE FLEET, which is #928's own required back-compat for every row already carrying an
 * unscoped field. The worker list is matched by THIS regex too (not left to a second, looser one), because
 * a hold whose trailing text does not fit either shape must fail exactly as open as a bad timestamp does --
 * see `fleetHoldWorkers`'s own comment for why a typo'd worker name is not read as "unscoped".
 *
 * @param body the row's body text
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- null is a body too (a row with none), and a default parameter covers only undefined
export function fleetHoldUntil(body: string | null | undefined): string | null {
  const match = FLEET_HOLD_LINE.exec(String(body ?? ""));
  if (!match) return null;
  return isCalendarUtc(match[1]) ? match[1] : null;
}
