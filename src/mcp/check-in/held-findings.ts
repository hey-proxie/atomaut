/** `check_in`'s line of the held findings (HEY-674). PURE. */
import type { HeldCounts } from "../../ticket-mode/board-filing/into-ticket/into-ticket.types.ts";
import type { FilingsView } from "../../ticket-mode/board-filing/route.types.ts";
import { agoWords, oneLine } from "../cap.ts";
import type { FilingsRead } from "./held-findings.types.ts";

/** The counts of `filings`, or null when they were not read or the board gives none. */
export const heldFindingsOf = (filings: FilingsView | null): HeldCounts | null => filings?.counts ?? null;

/**
 * The line, none for a board that gives no counts.
 * @param read what `GET /api/filings` answered and why it did not
 * @param read.value the answer, or null
 * @param read.failure why it was not read, or null
 * @param now the time (ms) the age is told at
 */
export function heldFindingsLine({ value, failure }: FilingsRead, now: number): string[] {
  if (failure !== null) return [`Held findings: not read (${oneLine(failure, 160)})`];
  const counts = heldFindingsOf(value);
  return counts === null ? [] : [`Held findings: ${countWords(counts, now)}`];
}

function countWords({ findings, serious, seriousSince }: HeldCounts, now: number): string {
  if (findings === 0) return "none";
  if (serious === 0) return `${findings}, none of them a silent failure or a defect`;
  const age = seriousSince === null ? "" : `, the oldest ${agoWords(seriousSince, now)} old`;
  return `${findings}, of them ${serious} silent failure${serious === 1 ? "" : "s"} or defect${serious === 1 ? "" : "s"}${age}`;
}
