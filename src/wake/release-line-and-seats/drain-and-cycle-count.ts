/**
 * The spare drain and the count of clean spawn-and-teardown cycles, both read from the cycle ledger: whether the drain holds the standing engineers back, and the run that counts toward #1950.
 */
import { readFileSync } from "node:fs";

import { sessionsFile } from "../../ticket-mode/seat-prompt/handoff-queue/lead-seats.ts";
import type { SpareCycle } from "../fyi-delivery-and-limits.types.ts";
import { readSpareCycles } from "../session-endings.ts";
import type { DrainPaths, RosterDrain } from "./drain-and-cycle-count.types.ts";
/**
 * The roles the drain holds back RIGHT NOW: the file's drained roles while {@link drainInForce}, none once a
 * cycle failed. The one reader `route`, the spawn and `row-claim` all take, so they cannot disagree.
 *
 * @param paths the cycle ledger, the sessions file and the reader
 * @param paths.cycles the ledger file ({@link sparePathsFrom})
 * @param paths.sessions the sessions file, `sessionsFile()` by default
 * @param paths.read the reader of the ledger, `readFileSync` by default
 */
export function activeDrain({ cycles, sessions = sessionsFile(), read = readFileSync }: DrainPaths): string[] {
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
 * A line that could not be parsed reads as a failure (`readSpareCycles`), so a corrupt ledger lifts the drain rather than hiding it.
 *
 * A RELEASE LINE (#2470, {@link isReleaseLine}) IS NOT A CYCLE: the newest line that is one decides, so a stall release lifts nothing.
 *
 * @param ledger the cycle ledger, oldest first
 */
export function drainInForce(ledger: Pick<SpareCycle, "clean" | "released">[]): boolean {
  const cycles = ledger.filter((line) => !isReleaseLine(line));
  return cycles.length === 0 || cycles.at(-1)?.clean === true;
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
  const { live } = JSON.parse(readFileSync(path, "utf8")) as RosterDrain;
  return live.filter((s) => s.role === "engineer" && s.drain === true).map((s) => s.name);
}
