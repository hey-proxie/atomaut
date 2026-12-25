// @ts-check
/**
 * `atomaut mcp`'s `check_in`: what a person's session reads at each check-in, in one call: the lanes, what changed, the runs under way, the queued runs that cannot start, the host and the errors.
 * @module
 */
import { DETAIL_SCHEMA, objectSchema, timeArgument, isDetailWanted } from "../tool-arguments.ts";
import type { Args } from "../tool-arguments.types.ts";
import { detailText } from "../cap.ts";
import type { TrimmableList } from "../cap.types.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { readTool } from "../read-tools.ts";
import type { ReadDependencies } from "../read-tools.types.ts";
import { type CheckInReads, PART_MS, readCheckIn } from "./check-in-reads.ts";
import { type CheckIn, checkInOf } from "./check-in-record.ts";
import { checkInText } from "./check-in-text.ts";

export { PART_MS };

const MINUTE_MS = 60_000;
const DEFAULT_MINUTES = 20;
const SINCE_REFUSAL = "since must be an ISO time, such as 2026-12-04T18:00:00Z, or a number of minutes back from now, such as 45";

const SINCE_SCHEMA = { type: ["string", "number"], description: `what changed and which errors repeat are told from here: an ISO time, or a number of minutes back from now; ${DEFAULT_MINUTES} when not given` } as const;

const LISTS: readonly TrimmableList[] = [
  { path: ["changes"], drop: "front", get: () => "board_log with a later since" },
  { path: ["items"], drop: "back", get: () => "needs_attention with detail: true" },
  { path: ["paperworkHolds"], drop: "back", get: () => "pr on each pull request" },
];

/**
 * The check-in tool, over `deps`.
 * @param deps the board and clock the tool reads with
 */
export function checkInTools(deps: ReadDependencies): Tool[] {
  return [readTool(deps, { name: "check_in", title: "Check in", inputSchema: objectSchema({ since: SINCE_SCHEMA, detail: DETAIL_SCHEMA }),
    description: "The first call of a check-in on the board: one read in place of needs_attention, board_status, board_log, errors and budget. How many items need a person, are watched, are unhealthy or are held filings, each item that needs a person in full; "
      + "what changed since `since` (runs started and finished, pull requests merged, runs handed to a person); the reviews that sent a pull request back since then, by kind (code or paperwork), and the heads held back for missing paperwork before a review; each pull request held for paperwork now, with how much is missing and since when; the runs under way and what each waits for; the queued runs that cannot start, and why, with each command's ask for cores that has waited 10 minutes and cannot start while the runs now live are live; the host's load, pressure, free memory and version; and the errors that repeat. "
      + "Concise by default; detail: true answers JSON." }, checkIn)];
}

/**
 * `check_in(since?, detail?)`.
 * @param deps the board and clock the read uses
 * @param args the arguments the caller sent
 */
async function checkIn(deps: ReadDependencies, args: Args): Promise<ToolAnswer> {
  const since = sinceArg(args, deps.now());
  const reads = await readCheckIn(deps.board, since);
  const now = deps.now();
  const record = checkInOf(reads, since, now);
  return { text: isDetailWanted(args) ? detailText(detailRecord(record, reads), LISTS, "needs_attention, board_status, board_log and errors") : checkInText({ record, reads, now }) };
}

/**
 * The start of the window, in ms: `args.since` as a number of minutes (a number or digits) or a time, else {@link DEFAULT_MINUTES} back. THROWS a sentence for anything else. PURE.
 * @param args the arguments the caller sent
 * @param now the current time, in ms
 */
function sinceArg(args: Args, now: number): number {
  const { since = DEFAULT_MINUTES } = args;
  const minutes = typeof since === "number" || /^\s*-?\d+\s*$/.test(String(since)) ? Number(since) : null;
  if (minutes !== null) return minutesBack(minutes, now);
  if (typeof since !== "string") throw new Error(SINCE_REFUSAL);
  return timeArgument(args, "since", now) ?? minutesBack(DEFAULT_MINUTES, now);
}

/** `minutes` before `now`. THROWS when `minutes` is not above zero. PURE. */
function minutesBack(minutes: number, now: number): number {
  if (!(minutes > 0)) throw new Error(SINCE_REFUSAL);
  return now - minutes * MINUTE_MS;
}

/**
 * The record `detail: true` answers: all of it, with the host as read and why each source that failed did. PURE.
 * @param checked the check-in worked out
 * @param reads every source's answer
 */
function detailRecord(checked: CheckIn, reads: CheckInReads): Readonly<Record<string, unknown>> {
  const { attention, since, ...record } = checked;
  const failures = Object.fromEntries(Object.entries(reads).flatMap(([name, { failure }]) => (failure === null ? [] : [[name, failure]])));
  return { since: new Date(since).toISOString(), counts: attention?.counts ?? null, items: attention?.items ?? [], ...record, host: reads.host.value, failures };
}
