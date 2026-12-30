// @ts-check
/**
 * `atomaut mcp`'s `errors` (HEY-289): the failed units and repeated errors of the monitoring store, or of the board's own host where it has no store, through the board's
 * `GET /api/monitoring/errors`. A run's own way to the same list is `atomaut errors`.
 * @module
 */
import { errorsText } from "../../ticket-mode/failure-alerts/errors.ts";
import type { ErrorsRead } from "../../ticket-mode/failure-alerts/errors.types.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import { CONCISE_BYTES, detailText, fitLines } from "../cap.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { readTool } from "../read-tools/read-tool.ts";
import type { ReadDependencies } from "../read-tools/read-tool.types.ts";
import { DETAIL_SCHEMA, isDetailWanted, objectSchema, optionalText, timeArgument, timeSchema } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import type { ErrorsQuery } from "./errors-tool.types.ts";

const HOUR_MS = 3_600_000;
/** Longer than the board takes at its slowest: 2 s for the door's probe, 12 s for its read, then 15 s for the journal in its place. */
const ERRORS_CALL_MS = 35_000;

/**
 * The errors tool, over `dependencies`.
 * @param dependencies the board the tool reads, and the clock it reads the hour back from
 */
export function errorTools(dependencies: ReadDependencies): Tool[] {
  return [
    readTool(dependencies, { name: "errors", title: "Failures", inputSchema: objectSchema({ since: timeSchema("only lines after this; 1h when not given, at most 30 days back, or 24 hours on a board with no monitoring store"),
      host: { type: "string", description: "only this host" }, unit: { type: "string", description: "only this unit, such as atomaut-instance.service" }, detail: DETAIL_SCHEMA }),
    description: "The units that failed or restarted and the errors that repeat, with counts. On the store host's board: on every host that ships its journal to the monitoring store, what its dashboard shows "
      + "(docs/guide/monitoring.md). On the board of a host that ships to the store: every host too, through the store host's read door; when that cannot be read, its own journal, and the first line says why. On a board with no store: on its own host only, from its journal, and the first line says so. detail: true answers JSON." }, errors),
  ];
}

async function errors(dependencies: ReadDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const now = dependencies.now();
  const sinceMs = timeArgument(toolArguments, "since", now) ?? now - HOUR_MS;
  const read = await askErrors(dependencies.board, { sinceMs, host: optionalText(toolArguments, "host"), unit: optionalText(toolArguments, "unit") });
  if (isDetailWanted(toolArguments)) return { text: detailText(read) };
  const [head = "", ...lines] = errorsText(read).split("\n");
  return { text: lines.length === 0 ? head : fitLines(head, lines, { limit: CONCISE_BYTES }) };
}

/** The list since `sinceMs`, of `host` and `unit` when given, as `board` answers it. */
export async function askErrors(board: BoardClient, { sinceMs, host, unit }: ErrorsQuery): Promise<ErrorsRead> {
  const query = new URLSearchParams({ since: String(sinceMs), ...(host !== undefined && { host }), ...(unit !== undefined && { unit }) });
  return (await board.read(`/api/monitoring/errors?${query}`, { timeoutMs: ERRORS_CALL_MS })) as ErrorsRead;
}
