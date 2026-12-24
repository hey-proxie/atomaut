import { closeSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import type { DecisionDeps } from "../decisions/decision-provider.ts";
import { readSwitches } from "../decisions/decision-provider.ts";
import { recordRouteOutcome, windowReadings } from "./engineer-route.ts";
import { printDiagnostic, processState } from "./triage-provider.ts";
import { EFFORT_UNKNOWN, summarise } from "../trace/haiku-tier-report.ts";

/** The vocabulary is fixed and small: only these four strings are written, and a closed row with no merge is `closed-without-merge`, an outcome of its own and not a missing one. */
export const ROUTE_OUTCOMES = Object.freeze(["merged-first-pass", "not-first-pass", "escalated", "closed-without-merge"] as const);
export type RouteOutcome = (typeof ROUTE_OUTCOMES)[number];

/**
 * What is known of a closed row. `compactions` is carried because the report's own row shape has it and the caller has it to hand; none of the four outcomes reads it (the
 * window's verdict, `window too small`, is `recordWindowTooSmall`'s line, once per row, and is a different question).
 */
export type RouteOutcomeFacts = { mergedPr: boolean; rejectedReviews: number; escalated: boolean; compactions: number };

const USE = "model-routing";
const ID_PREFIX = "row-";
const isCount = (value: number): boolean => Number.isInteger(value) && value >= 0;

export type ClosedRowDeps = Pick<DecisionDeps, "logPath" | "now" | "diagnostic" | "read" | "switches" | "switchesPath">;

/**
 * Whether the log routed the row and holds no outcome of the vocabulary for it yet: the whole of "this row is owed a line".
 * @param lines the log's lines as values
 * @param row the closed row's number
 */
const owed = (lines: readonly unknown[], row: number): boolean => windowReadings(lines).some((reading) => reading.row === row) && !hasOutcome(lines, row);

/**
 * Whether the log already holds a vocabulary outcome for the row: what makes a second close-out a no-op.
 * @param lines the log's lines as values
 * @param row the closed row's number
 */
function hasOutcome(lines: readonly unknown[], row: number): boolean {
  return lines.some((line) => {
    const entry = line as { use?: unknown; id?: unknown; outcome?: unknown } | null | undefined;
    return entry?.use === USE && entry.id === `${ID_PREFIX}${row}` && (ROUTE_OUTCOMES as readonly unknown[]).includes(entry.outcome);
  });
}

/**
 * The row's lock file, beside the log (the directory the log is already in, so no directory is made for it).
 * @param logPath the decision log's path
 * @param row the closed row's number
 */
export const rowLockPath = (logPath: string, row: number): string => `${logPath}.outcome-${row}.lock`;

/**
 * WRITE THE OUTCOME OF A CLOSED ROW, ONCE, AND ONLY FOR A ROW THE LOG ROUTED. Returns the outcome it wrote, or `null` when it wrote nothing; it never throws. The reasons it
 * wrote nothing that are faults (a log that could not be read, facts that are not counts, a lock it could not take) go to the diagnostic; the four that are by design (no log, the
 * use off, no route line, a second close-out) are quiet.
 *
 * ONCE PER ROW HOLDS UNDER TWO CLOSE-OUTS AT THE SAME INSTANT, because the report keeps the LAST outcome of a row and two appends of different facts would leave it the one that
 * happened to land second. Reading the log and appending are two steps of `recordRouteOutcome` (a plain append, and not this file's to change), so the pair is made one by an
 * exclusive per-row lock file: created with `wx`, held across the re-read and the append, removed in a `finally`. A close-out that finds the lock held writes NOTHING and says so; it
 * does not wait, because the holder is writing the same row's outcome and a second reading of it is exactly what is not wanted. The cost is that a process killed inside that window
 * (a read and an append, microseconds) leaves the lock, and the row gets no outcome until it is removed: LOUD (the diagnostic names the file), and the fail-closed side, where the
 * other choice was a wrong outcome that is tuned from. Nothing steals a lock for its age: a steal is itself a race, and one that ends in two writers.
 *
 * The read before the lock is only so that a row owed nothing (no log, the use off, no route line, an outcome already there) touches nothing on disk: the log is not created and
 * no lock file is made for it. The read INSIDE the lock is the one the append is decided on.
 * It is called by a host-side process, not by `close-rows-for-merged-pr.ts`, because that script runs on a GitHub-hosted runner that cannot see the host's log.
 * @param row the closed row's number
 * @param facts what is known of the closed row
 * @param deps where the log is and how it is read, with the switches that decide whether it is written
 */
export function recordClosedRow(row: number, facts: RouteOutcomeFacts, deps: ClosedRowDeps): RouteOutcome | null {
  const { logPath, diagnostic = printDiagnostic } = deps;
  if (logPath === undefined) return null;
  const outcome = owedOutcomeOf({ row, facts, deps, logPath });
  if (outcome === null) return null;
  const lockPath = rowLockPath(logPath, row);
  const lock = takeLock(lockPath, row, diagnostic);
  if (lock === null) return null;
  return writeUnderLock({ row, outcome, deps, logPath, lock, lockPath, diagnostic });
}

/**
 * The outcome the row is owed by the log and the switch, or `null` when it is owed none. Reads only.
 * @param site the row, its facts, the log's path and the deps the log is read with
 * @param site.row the closed row's number
 * @param site.facts what is known of the closed row
 * @param site.deps where the log is and how it is read, with the switches that decide whether it is written
 * @param site.logPath the decision log's path
 */
function owedOutcomeOf(site: { row: number; facts: RouteOutcomeFacts; deps: ClosedRowDeps; logPath: string }): RouteOutcome | null {
  const { row, facts, deps, logPath } = site;
  const { diagnostic = printDiagnostic } = deps;
  const read = deps.read ?? readFileSync;
  const switches = deps.switches ?? (deps.switchesPath === undefined ? {} : readSwitches(deps.switchesPath, { diagnostic, state: processState, read }));
  if (switches[USE] !== true) return null;
  const before = readLog(logPath, read, diagnostic);
  if (before === null || !owed(before, row)) return null;
  return outcomeOrFault(row, facts, diagnostic);
}

/** What the locked write needs: the row's outcome, its log and lock, and the deps it is read and appended with. */
type LockedWrite = { row: number; outcome: RouteOutcome; deps: ClosedRowDeps; logPath: string; lock: number; lockPath: string; diagnostic: (line: string) => void };

/**
 * Appends the row's outcome while holding its lock, then releases the lock whatever happens.
 * @param site the locked write, with the lock's file descriptor
 */
function writeUnderLock(site: LockedWrite): RouteOutcome | null {
  try {
    return appendIfStillOwed(site);
  } finally {
    closeSync(site.lock);
    removeLockFile(site.lockPath, site.diagnostic);
  }
}

/**
 * Re-reads the log under the lock and appends the outcome only if the row is still owed one.
 * @param site the locked write, with the lock's file descriptor
 */
function appendIfStillOwed(site: LockedWrite): RouteOutcome | null {
  writeSync(site.lock, `${process.pid}\n`);
  const inside = readLog(site.logPath, site.deps.read ?? readFileSync, site.diagnostic);
  if (inside === null || !owed(inside, site.row)) return null;
  recordRouteOutcome(site.row, site.outcome, site.deps);
  return site.outcome;
}

/**
 * Removes the row's lock file, saying on `diagnostic` when it cannot.
 * @param lockPath the row's lock file
 * @param diagnostic where a failure to remove it is said
 */
function removeLockFile(lockPath: string, diagnostic: (line: string) => void): void {
  try {
    unlinkSync(lockPath);
  } catch {
    diagnostic(`atomaut: route-outcome: ${lockPath} could not be removed; the row's outcome is written, and a later close-out of it will find the lock held`);
  }
}

/**
 * The outcome of the row's facts, or `null` with the fault said on `diagnostic` when the facts throw (a count that is not a whole number of reviews).
 * @param row the closed row
 * @param facts what is known of the closed row
 * @param diagnostic where a fault is said
 */
function outcomeOrFault(row: number, facts: RouteOutcomeFacts, diagnostic: (line: string) => void): RouteOutcome | null {
  try {
    return routeOutcomeOf(facts);
  } catch (err) {
    diagnostic(`atomaut: route-outcome: row ${row} has no outcome written: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/**
 * The row's exclusive lock file, created with `wx` and held across the re-read and the append, or `null` with the reason said on `diagnostic` when it
 * could not be taken (another close-out holds it, or the file system refused).
 * @param lockPath the row's lock file
 * @param row the closed row
 * @param diagnostic where the refusal is said
 */
function takeLock(lockPath: string, row: number, diagnostic: (line: string) => void): number | null {
  try {
    return openSync(lockPath, "wx");
  } catch (err) {
    diagnostic(lockRefusalOf(err, lockPath, row));
    return null;
  }
}

/**
 * What is said when the row's lock file could not be taken.
 * @param err the error the file system threw
 * @param lockPath the row's lock file
 * @param row the closed row
 */
function lockRefusalOf(err: unknown, lockPath: string, row: number): string {
  const held = (err as { code?: string })?.code === "EEXIST";
  return `atomaut: route-outcome: row ${row} has no outcome written by this close-out: ${held ? `another close-out holds ${lockPath} (remove it if none is running)` : `${lockPath} could not be taken`}`;
}

/**
 * The log's lines as values, or `null` when the log could not be read (an absent one is quiet, any other fault goes to the diagnostic).
 * @param logPath the decision log's path
 * @param read the reader of the log's text
 * @param diagnostic where a fault is said
 */
function readLog(logPath: string, read: NonNullable<ClosedRowDeps["read"]>, diagnostic: (line: string) => void): unknown[] | null {
  try {
    return String(read(logPath, "utf8")).split("\n").filter((line) => line !== "").map(parsed);
  } catch (err) {
    if ((err as { code?: string })?.code !== "ENOENT") diagnostic("atomaut: route-outcome: the decision log could not be read, so no outcome was written");
    return null;
  }
}

/**
 * A log line as a value, or `undefined` for one that is not JSON (a half-written tail), so one bad line does not stop the read.
 * @param line one line of the log
 */
function parsed(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

/**
 * THE OUTCOME OF ONE ROW, from its facts alone. Pure. A count that is not a whole number of reviews is a fact nobody read, and it THROWS rather than be taken for "no rejections" or
 * for "one": absence is not proof, and a wrong outcome line is worse than none because it is tuned from.
 * First pass is defined once, in `summarise` (trace/haiku-tier-report.ts), so this hands it a one-row summary and reads the answer back: a second copy of the rule would be a second definition the day one of them moved.
 * An escalation wins over a merge, because the merge was not the route's profile coping.
 * @param facts what is known of the closed row
 * @param facts.mergedPr whether a pull request of the row merged
 * @param facts.rejectedReviews the number of changes-requested reviews on earlier heads
 * @param facts.escalated whether the worker the route started was escalated
 * @param facts.compactions the row's compaction count, which no outcome reads
 */
export function routeOutcomeOf({ mergedPr, rejectedReviews, escalated, compactions }: RouteOutcomeFacts): RouteOutcome {
  if (!isCount(rejectedReviews) || !isCount(compactions)) {
    throw new RangeError(`route-outcome: rejectedReviews (${String(rejectedReviews)}) and compactions (${String(compactions)}) must each be a count`);
  }
  if (escalated) return "escalated";
  const { firstPassRate } = summarise([{ number: 0, haiku: false, merged: mergedPr, rejections: rejectedReviews, compactions, oversize: 0, turns: 0, costUsd: 0, unpriced: 0, effort: EFFORT_UNKNOWN }]);
  if (firstPassRate === null) return "closed-without-merge";
  return firstPassRate === 1 ? "merged-first-pass" : "not-first-pass";
}
