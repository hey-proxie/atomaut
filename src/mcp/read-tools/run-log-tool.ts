/** `run_log`: a run's log over the window asked for. */
import { readEntry } from "../board/board-reads.ts";
import { CONCISE_BYTES, detailText, fitLines } from "../cap.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { DETAIL_SCHEMA, isDetailWanted, KEY_SCHEMA, keyArgument, objectSchema, timeArgument, timeSchema } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import { readTool } from "./read-tool.ts";
import type { ReadDependencies } from "./read-tool.types.ts";
import { eventLine, runLogList } from "./run-log-lines.ts";

export function runLogTool(dependencies: ReadDependencies): Tool {
  return readTool(dependencies, { name: "run_log", title: "Run log", inputSchema: objectSchema({ key: KEY_SCHEMA, since: timeSchema("only events after this"), until: timeSchema("only events at or before this"), detail: DETAIL_SCHEMA }, ["key"]),
      description: "A run's log on the board, newest last, after `since` and up to `until` when they are given. With detail: true the answer is the list of events, or `{ items, omitted }` when it is trimmed to fit, oldest dropped first." }, runLog);
}

/**
 * `run_log(key, since?, until?)`: the run's log after `since` and up to `until`, newest last.
 * @param dependencies the board and the clock
 * @param commandArguments the tool's arguments
 */
export async function runLog(dependencies: ReadDependencies, commandArguments: Arguments): Promise<ToolAnswer> {
  const key = keyArgument(commandArguments);
  const since = timeArgument(commandArguments, "since", dependencies.now());
  const until = timeArgument(commandArguments, "until", dependencies.now());
  const read = await readEntry(dependencies.board, key);
  const events = read.runLog.filter(({ at }) => (since === undefined || at > since) && (until === undefined || at <= until));
  if (isDetailWanted(commandArguments)) return { text: detailText(events, [runLogList(key, [])], "run_log with a later since or an earlier until") };
  const head = `${key}: ${events.length} event${events.length === 1 ? "" : "s"}${windowWords(since, until)}, newest last:`;
  return { text: fitLines(head, events.map(eventLine), { limit: CONCISE_BYTES, fromEnd: true }) };
}

/**
 * A time (ms) as the minute it falls in, in UTC, such as `2026-12-04T14:59Z`. PURE.
 * @param time the time in milliseconds
 */
const minuteStamp = (time: number): string => `${new Date(time).toISOString().slice(0, 16)}Z`;

/**
 * The log's words for the window it was read in, such as ` since 2026-12-04T14:59Z`. PURE.
 * @param since the start of the window (ms), or undefined
 * @param until the end of the window (ms), or undefined
 */
function windowWords(since: number | undefined, until: number | undefined): string {
  return `${since === undefined ? "" : ` since ${minuteStamp(since)}`}${until === undefined ? "" : ` until ${minuteStamp(until)}`}`;
}
