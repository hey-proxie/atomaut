// @ts-check
/**
 * `atomaut mcp`'s `check_in`: what a person's session reads at each check-in, in one call: the lanes, what changed, the runs under way, the queued runs that cannot start, the host and the errors.
 * @module
 */
import { detailText } from "../cap.ts";
import type { TrimmableList } from "../cap.types.ts";
import type { HereView } from "../check-here/check-here.types.ts";
import { checksHerePart, checksInWindow } from "../check-here/check-in-part.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { readTool } from "../read-tools/read-tool.ts";
import type { ReadDependencies } from "../read-tools/read-tool.types.ts";
import { DETAIL_SCHEMA, isDetailWanted, objectSchema, timeArgument } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import { allowanceLines } from "./allowance-lines.ts";
import { readCheckIn } from "./check-in-reads.ts";
import type { CheckInReads } from "./check-in-reads.types.ts";
export {PART_MS} from "./check-in-reads.ts";
import { checkInOf } from "./check-in-record.ts";
import type { CheckIn } from "./check-in-record.types.ts";
import { checkInText } from "./check-in-text.ts";
import { parkedPart } from "./parked-checks.ts";
import { postponedPart } from "./postponed-checks.ts";



const MINUTE_MS = 60_000;
const DEFAULT_MINUTES = 20;
const SINCE_REFUSAL = "since must be an ISO time, such as 2026-12-04T18:00:00Z, or a number of minutes back from now, such as 45";

const SINCE_SCHEMA = { type: ["string", "number"], description: `what changed and which errors repeat are told from here: an ISO time, or a number of minutes back from now; ${DEFAULT_MINUTES} when not given` } as const;

const LISTS: readonly TrimmableList[] = [
  { path: ["checksHere"], drop: "back", keyOf: (check) => (check as HereView).id, get: () => "check_here with each id under keys" },
  { path: ["changes"], drop: "front", get: () => "board_log with a later since" },
  { path: ["items"], drop: "back", get: () => "needs_attention with detail: true" },
  { path: ["unqueued"], drop: "back", get: () => "check_in without detail" },
  { path: ["heldPulls"], drop: "back", get: () => "check_in without detail" },
  { path: ["paperworkHolds"], drop: "back", get: () => "pr on each pull request" },
  { path: ["postponedChecks"], drop: "back", get: () => "check_in without detail" },
  { path: ["triage", "closed"], drop: "back", get: () => "filings(state: \"dismissed\")" },
  { path: ["triage", "wouldClose"], drop: "back", get: () => "board_log(kind: \"triage\") and the triage record on the board's host" },
  { path: ["triage", "forOwner"], drop: "back", get: () => "filings" },
];

/**
 * The check-in tool, over `dependencies`.
 * @param dependencies the board and clock the tool reads with
 */
export function checkInTools(dependencies: ReadDependencies): Tool[] {
  return [readTool(dependencies, { name: "check_in", title: "Check in", inputSchema: objectSchema({ since: SINCE_SCHEMA, detail: DETAIL_SCHEMA }),
    description: "The first call of a check-in on the board: one read in place of needs_attention, board_status, board_log, errors and budget. How many items need a person, are watched, are unhealthy or are held filings, each item that needs a person in full; how many findings are held, how many of them are silent failures or defects, and how old the oldest of those is; when triage last ran, how many notes it filed and closed and how many it left for you (detail: true lists those with what would settle each, and the closed ones with their proof); the automatic answers since the last check-in, each with the call that overrules it; "
      + "what changed since `since` (runs started and finished, pull requests merged, runs handed to a person); the reviews that sent a pull request back since then, by kind (code or paperwork), and the heads held back for missing paperwork before a review; each pull request held for paperwork now, with how much is missing and since when; every open pull request that is approved and neither armed nor in the merge queue, with what the queue last did to it, and every approved one whose head has had no check run for over 5 minutes; the runs under way and what each waits for; each round on an open pull request that has waited over 5 minutes, and for what; each pull request the board holds, for how long and what it waits for, those held over 30 minutes at the very top; the other queued runs that cannot start, and why, with each command's ask for cores that has waited 10 minutes and cannot start while the runs now live are live; the host's load, pressure, free memory and version; the After-merge checks postponed, each with what it waits for; how many person checks are parked, and when the next comes back; the results of the checks this board ran for other tickets (check_here) that ended since `since`, and those under way; and the errors that repeat; and each GitHub allowance that is under 20% or could not be read. "
      + "Concise by default; detail: true answers JSON." }, checkIn)];
}

/**
 * `check_in(since?, detail?)`.
 * @param dependencies the board and clock the read uses
 * @param arguments_ the arguments the caller sent
 */
async function checkIn(dependencies: ReadDependencies, arguments_: Arguments): Promise<ToolAnswer> {
  const since = sinceArgument(arguments_, dependencies.now());
  const reads = await readCheckIn(dependencies.board, { since, isAsked: arguments_.since !== undefined });
  const now = dependencies.now();
  const record = checkInOf(reads, since, now);
  return { text: isDetailWanted(arguments_) ? detailText(detailRecord(record, reads), LISTS, "needs_attention, board_status, board_log and errors") : [checkInText({ record, reads, now }), ...allowanceLines(reads.signals), ...checksHerePart(reads.checksHere, since), ...postponedPart(reads.queue.value?.afterMergePostponed), ...parkedPart(reads.queue.value?.afterMergeChecks)].join("\n") };
}

/**
 * The start of the window, in ms: `arguments_.since` as a number of minutes (a number or digits) or a time, else {@link DEFAULT_MINUTES} back. THROWS a sentence for anything else. PURE.
 * @param arguments_ the arguments the caller sent
 * @param now the current time, in ms
 */
function sinceArgument(arguments_: Arguments, now: number): number {
  const { since = DEFAULT_MINUTES } = arguments_;
  const minutes = typeof since === "number" || /^\s*-?\d+\s*$/.test(String(since)) ? Number(since) : null;
  if (minutes !== null) return minutesBack(minutes, now);
  if (typeof since !== "string") throw new TypeError(SINCE_REFUSAL);
  return timeArgument(arguments_, "since", now) ?? minutesBack(DEFAULT_MINUTES, now);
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
  return { since: new Date(since).toISOString(), counts: attention?.counts ?? null, items: attention?.items ?? [], ...record, postponedChecks: reads.queue.value?.afterMergePostponed ?? [], host: reads.host.value, checksHere: reads.checksHere.value === null ? [] : checksInWindow(reads.checksHere.value, checked.since), failures };
}
