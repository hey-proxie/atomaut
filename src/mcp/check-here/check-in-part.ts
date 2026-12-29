// @ts-check
/**
 * `check_in`'s part for the checks this board runs for other tickets (HEY-580): each result that ended in the window whole, newest first and at most {@link SHOWN_WHOLE},
 * then a line for each older one in the window and for each run under way. PURE.
 */
import { clockOf, fitLines, oneLine } from "../cap.ts";
import type { Part } from "../check-in/check-in-reads.types.ts";
import type { ChecksHereRead, HereView } from "./check-here.types.ts";
import { readCall, stateWords } from "./words.ts";

/** The most results shown whole: each may be 4000 characters, and the rest are one call away. */
const SHOWN_WHOLE = 3;

/** The most bytes the lines of the calls not shown whole take. */
const LINES_BYTES = 1536;

/** The section for the board's `value`, in the window from `since`: nothing when there is none, and the `failure` when it was not read. */
export function checksHerePart({ value, failure }: Part<ChecksHereRead>, since: number): string[] {
  if (value === null) return [`Checks run here: not read (${oneLine(failure ?? "not served", 160)})`];
  const calls = checksInWindow(value, since);
  if (calls.length === 0) return [];
  const whole = calls.slice(0, SHOWN_WHOLE).filter(({ text }) => text !== undefined);
  const lines = calls.slice(whole.length).map(callLine);
  const rest = lines.length === 0 ? [] : [fitLines("Not shown whole:", lines, { limit: LINES_BYTES })];
  return ["Checks run here for other tickets:", ...whole.flatMap(({ text = "" }) => [text, ""]), ...rest];
}

/** The calls of `checks` a check-in tells of: those that ended at `since` or later, newest first, then those under way. */
export function checksInWindow({ checks }: ChecksHereRead, since: number): HereView[] {
  const ended = checks.filter(({ endedAt }) => endedAt !== undefined && endedAt >= since).toSorted((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
  return [...ended, ...checks.filter(({ state }) => state !== "ended")];
}

/** One `call` not shown whole, as a line: its verdict and end, or where it stands. */
function callLine(call: HereView): string {
  const { id, from, verdict = "not run", endedAt } = call;
  if (endedAt === undefined) return `- ${id} for ${from}: ${stateWords(call)}`;
  return `- ${id} for ${from}: ${verdict.toUpperCase()}, ended ${clockOf(endedAt)}: ${readCall(id)}`;
}
