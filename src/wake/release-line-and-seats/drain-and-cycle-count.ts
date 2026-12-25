/**
 * The spare drain and the count of clean spawn-and-teardown cycles, both read from the cycle ledger: whether the drain holds the standing engineers back, and the run that counts toward #1950.
 */
import { readFileSync } from "node:fs";
import type { SpareCycle } from "../fyi-delivery-and-limits.types.ts";
import { sessionsFile } from "../seat-reset.ts";
import { EXIT } from "../exit-and-limits.ts";
import { readSpareCycles } from "../session-endings.ts";
/** #1950's bar: consecutive clean spawn-and-teardown cycles before `ceo` files the retirement row. */
export const CLEAN_CYCLES_TARGET = 20;
/**
 * The roles the drain holds back RIGHT NOW: the file's drained roles while {@link drainInForce}, none once a
 * cycle failed. The one reader `route`, the spawn and `row-claim` all take, so they cannot disagree.
 *
 * @param paths the cycle ledger, the sessions file and the reader
 * @param paths.cycles the ledger file ({@link sparePathsFrom})
 * @param paths.sessions the sessions file, `sessionsFile()` by default
 * @param paths.read the reader of the ledger, `readFileSync` by default
 */
export function activeDrain({ cycles, sessions = sessionsFile(), read = readFileSync }: { cycles: string; sessions?: string | URL; read?: typeof readFileSync; }): string[] {
  return drainInForce(readSpareCycles(cycles, read)) ? drainedRoles(sessions) : [];
}

/**
 * Is the drain in force, given the cycle ledger (oldest first)?
 *
 * IT LIFTS ITSELF ON A FAILED CYCLE, which is the chairman's safety condition for having no fixed cap: the drain
 * is in force only while the NEWEST line is clean, so one failure hands the standing three their claims back
 * with nobody's edit. Re-arming it is `ceo`'s and is an edit to `sessions.json`.
 *
 * AN EMPTY LEDGER KEEPS IT IN FORCE. Nothing has failed, and nothing else would ever start the count: with the
 * drain off until a first line existed, the standing three would take every row and no cycle would be run.
 * (`spawn:cycles` still refuses to print that as a count -- the two questions are different.) A line that could
 * not be parsed reads as a failure (`readSpareCycles`), so a corrupt ledger lifts the drain rather than hiding it.
 *
 * A RELEASE LINE (#2470, {@link isReleaseLine}) IS NOT A CYCLE: the newest line that is one decides, so a stall release lifts nothing.
 *
 * @param ledger the cycle ledger, oldest first
 */
export function drainInForce(ledger: Pick<SpareCycle, "clean" | "released">[]): boolean {
  const cycles = ledger.filter((line) => !isReleaseLine(line));
  return cycles.length === 0 || cycles[cycles.length - 1].clean === true;
}

/**
 * IS THIS LINE A RELEASE THE GATE MADE, NOT A CYCLE THE INSTANCE ENDED (#2470, done-when 5)? DECIDED, NOT DEFAULTED.
 *
 * A stall release used to have exactly two ways to be written, and each was wrong. As `clean: false` it lifts #2324's drain by its own
 * rule -- the drain is in force only while the NEWEST line is clean -- so the standing engineers would resume claiming the moment ONE
 * instance stalled. As `clean: true` it would count toward #1950's run for a cycle that ended with the row unfinished. THE DECISION: a
 * release line is neither. It is written (`clean: false`, because that is what it is, and any reader that knows nothing of it counts
 * it as the failure it is not fooled by) and carries `released`, and {@link consecutiveClean} and {@link drainInForce} both SKIP it --
 * it neither extends nor resets a run, and it neither lifts the drain nor holds it. A stalled instance is not evidence that
 * one-instance-one-row failed; an instance that leaked a second row or left work behind still is, and still writes the line that says so.
 *
 * @param line the ledger line to ask about
 */
export function isReleaseLine(line: Pick<SpareCycle, "released">): boolean {
  return line.released !== undefined;
}

/**
 * The engineer roles `sessions.json` MARKS `drain`, in file order. READ, NOT TYPED, for #2279's reason, and a
 * ROLE fact like `spare` (`_rolesNotProcesses`): it names no pane.
 *
 * @param [path] the roster file; a parameter so a test can hand it a fixture
 */
export function drainedRoles(path: string | URL = sessionsFile()): string[] {
  const { live } = (
    JSON.parse(readFileSync(path, "utf8")) as { live: { name: string, role: string, drain?: boolean }[] });
  return live.filter((s) => s.role === "engineer" && s.drain === true).map((s) => s.name);
}

/**
 * `spawn:cycles` -- #1950's 20 as a command's output rather than a comment.
 *
 * AN EMPTY LEDGER IS NOT `0` and exits non-zero: "no cycle has run" and "the run was broken at zero" are
 * different statements, and a count that printed `0` for the first would be read by whoever is deciding whether
 * the condition is near. The last line is printed verbatim, so the run length can be checked against it.
 *
 * @param ledger oldest first
 * @param drained the drain `sessions.json` marks
 */
export function cyclesReport(ledger: SpareCycle[], drained: string[]): { exit: number; stdout: string; stderr: string; } {
  const { run, empty } = consecutiveClean(ledger);
  if (empty) {
    return { exit: EXIT.ATTENTION, stdout: "", stderr: "spawn:cycles: the ledger is EMPTY -- no spawn-and-teardown "
      + "cycle has ended yet, so nothing has been counted. That is NOT 0 of "
      + `${CLEAN_CYCLES_TARGET}: a run of zero would mean a cycle failed.\n` };
  }
  return { exit: 0, stderr: "", stdout: cyclesStdout(ledger, drained, run) };
}

function cyclesStdout(ledger: SpareCycle[], drained: string[], run: number): string {
  const last = ledger[ledger.length - 1];
  const legacy = ledger.filter((line) => !Array.isArray(line.rows)).length;
  return `clean cycles in the current run: ${run} of ${CLEAN_CYCLES_TARGET}\n`
    + `last ledger line: ${JSON.stringify(last)}\n`
    + `ledger lines: ${ledger.length}\n`
    + `legacy lines counted for nothing (no rows field, #2407): ${legacy}\n`
    + `release lines counted for nothing (claims the gate took back, #2470): ${ledger.filter(isReleaseLine).length}\n`
    + `drain: ${drainHeld(ledger, drained)}\n`;
}

function drainHeld(ledger: SpareCycle[], drained: string[]): string {
  return drainInForce(ledger)
    ? `IN FORCE on ${drained.join(", ") || "no role (no role is marked drain)"}`
    : "LIFTED -- the last cycle was not clean, so the standing engineers claim again until `ceo` re-arms it";
}

/**
 * The current run of clean cycles, read from the ledger -- THE FUNCTION #1950's 20 IS READ FROM.
 *
 * `empty` IS SEPARATE FROM `run: 0` because they are different statements: a ledger of one failure says the
 * run was broken, and an EMPTY ledger says nothing has been measured, which must not read as "0 of 20 clean"
 * to anyone deciding whether the condition is close. A failure resets the run; a clean line extends it.
 *
 * ONLY A SINGLE-ROW CLEAN LINE COUNTS (#2407, `ceo`'s ruling on the chairman's point that a cycle spanning three rows is
 * not the cycle the rule means). A line's `rows` is the account, so **a line with no `rows` field is LEGACY and counts
 * for nothing -- never as a reset and never as evidence**, which is what lets the arithmetic not be argued with
 * afterwards: the two lines on the ledger when this landed were 2 of 20, one of them a three-row cycle, and the count
 * restarts at 0. Any other line that has `rows` and is not a clean single-row one (a failure, a multi-row line, the
 * unreadable placeholder {@link readSpareCycles} makes) RESETS the run.
 *
 * A RELEASE LINE (#2470) IS SKIPPED -- neither counted nor a reset: see {@link isReleaseLine}.
 *
 * @param ledger oldest first
 */
export function consecutiveClean(ledger: Pick<SpareCycle, "clean" | "rows" | "released">[]): { run: number; empty: boolean; } {
  let run = 0;
  for (const line of ledger) {
    if (!Array.isArray(line.rows) || isReleaseLine(line)) continue;
    run = line.clean === true && line.rows.length === 1 ? run + 1 : 0;
  }
  return { run, empty: ledger.length === 0 };
}
