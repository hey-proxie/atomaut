/** `check_in`'s lines of the held findings (HEY-674), and of what triage did with them (HEY-675). PURE. */
import type { HeldCounts } from "../../ticket-mode/board-filing/into-ticket/into-ticket.types.ts";
import type { FilingsView } from "../../ticket-mode/board-filing/route.types.ts";
import type { RunSeen, TriageSeen } from "../../ticket-mode/triage/board/seen/seen.types.ts";
import { agoWords, oneLine } from "../cap.ts";
import type { FilingsRead, FindingsTold } from "./held-findings.types.ts";

/** The counts of `filings` and what triage did, each null when they were not read or the board says nothing of it. */
export const findingsTold = (filings: FilingsView | null): FindingsTold => ({ heldFindings: filings?.counts ?? null, triage: filings?.triage ?? null });

/**
 * The lines: none for a board that gives no counts, and no triage line from one that says nothing of it.
 * @param read what `GET /api/filings` answered and why it did not
 * @param read.value the answer, or null
 * @param read.failure why it was not read, or null
 * @param now the time (ms) the age is told at
 */
export function heldFindingsLine({ value, failure }: FilingsRead, now: number): string[] {
  if (failure !== null) return [`Held findings: not read (${oneLine(failure, 160)})`];
  const { heldFindings, triage } = findingsTold(value);
  return [...(heldFindings === null ? [] : [`Held findings: ${countWords(heldFindings, now)}`]), ...(triage === null ? [] : [`Triage: ${triageWords(triage, now)}`])];
}

/** What is said of `triage` at `now`. A run that failed is said before the last good one, so that it never reads as nothing to do. */
function triageWords(triage: TriageSeen, now: number): string {
  if (triage.state === "off") return "off";
  if (triage.state === "no-goal") return "on, but no goal is stated (tickets.triage.goal)";
  if (triage.state === "unread") return `not read (${oneLine(triage.failure, 160)})`;
  const { last, good, forOwner } = triage;
  if (last === null) return "on, not run yet";
  if (last.state === "done") return `last ran ${ranWords(last, forOwner.length, now)}`;
  if (last.hasCounts) return `${endedWords(last, now)}: ${countedWords(last, forOwner.length)}`;
  const before = good === null ? "" : `; the last good run ${ranWords(good, forOwner.length, now)}`;
  return `${endedWords(last, now)}${before}`;
}

/** How a `run` that is not done stands at `now`. */
function endedWords(run: RunSeen, now: number): string {
  const { at, state, reason } = run;
  const ago = `${agoWords(at, now)} ago`;
  if (state === "running") return `running, started ${ago}`;
  const why = reason === undefined ? "" : `: ${oneLine(reason, 160)}`;
  if (state === "failed") return `the last run failed ${ago}${why}`;
  if (state === "stopped") return `the last run was stopped ${ago}, as starts were held back${why}`;
  return `the last run was interrupted ${ago}: the board ended under it`;
}

/** When a `run` with a result ran, told at `now`, and what it did with the notes, `left` of them the owner's now. */
function ranWords(run: RunSeen, left: number, now: number): string {
  return `${agoWords(run.at, now)} ago: ${countedWords(run, left)}`;
}

/** What a `run` with a result did with the notes, `left` of them the owner's now. */
function countedWords(run: RunSeen, left: number): string {
  const { isActed, filed, closed, failures } = run;
  const did = isActed ? `filed ${filed}, closed ${closed}` : `would file ${filed}, would close ${closed}`;
  const failed = failures.length === 0 ? "" : `; ${failures.length} of its steps failed, the first: ${oneLine(failures[0], 160)}`;
  return `${did}, left ${left} for you${failed}`;
}

function countWords({ findings, serious, seriousSince }: HeldCounts, now: number): string {
  if (findings === 0) return "none";
  if (serious === 0) return `${findings}, none of them a silent failure or a defect`;
  const age = seriousSince === null ? "" : `, the oldest ${agoWords(seriousSince, now)} old`;
  return `${findings}, of them ${serious} silent failure${serious === 1 ? "" : "s"} or defect${serious === 1 ? "" : "s"}${age}`;
}
