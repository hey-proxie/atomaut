/**
 * `atomaut mcp`'s `monitoring` (HEY-592): the log lines and figures the monitoring store holds, through the board's `GET /api/monitoring/read`. A run's own way to the same reads is `atomaut monitoring`.
 * @module
 */
import type { BoardClient } from "../board/board-client.types.ts";
import { CONCISE_BYTES, detailText, fitLines } from "../cap.ts";
import type { TrimmableList } from "../cap.types.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { readTool } from "../read-tools/read-tool.ts";
import type { ReadDependencies } from "../read-tools/read-tool.types.ts";
import { DETAIL_SCHEMA, isDetailWanted, objectSchema, optionalPositive, optionalText, timeArgument, timeSchema } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import type { MonitoringAsk, MonitoringRead } from "./monitoring.types.ts";
import { monitoringText } from "./monitoring-text.ts";

const DROPPABLE: readonly TrimmableList[] = [
  { path: ["lines"], drop: "front", get: () => "monitoring with a later since, or a smaller limit" },
  { path: ["series"], drop: "back", get: () => "monitoring with a narrower query" },
];

const INPUT = objectSchema({
  read: { type: "string", enum: ["logs", "figures"], description: "logs answers stored log lines, figures the series of a MetricsQL expression" },
  host: { type: "string", description: "logs: only this host" },
  unit: { type: "string", description: "logs: only this unit, such as atomaut-instance.service" },
  level: { type: "string", enum: ["info", "warn", "error"], description: "logs: only lines of this level" },
  match: { type: "string", description: "logs: only lines that hold this text, taken literally" },
  limit: { type: "integer", minimum: 1, description: "logs: how many of the newest lines; 100 when not given, at most 500" },
  query: { type: "string", description: "figures: a MetricsQL expression, with no label function" },
  step: { type: "integer", minimum: 1, description: "figures: seconds between points; 60 when not given, raised for a long window" },
  since: timeSchema("only what is after this; 1h when not given, at most 30 days back"),
  until: timeSchema("only what is before this; now when not given"),
  detail: DETAIL_SCHEMA,
}, ["read"]);

/**
 * The monitoring tool, over `dependencies`.
 * @param dependencies the board the tool reads, and the clock its times are counted back from
 */
export function monitoringTools(dependencies: ReadDependencies): Tool[] {
  return [
    readTool(dependencies, { name: "monitoring", title: "Logs and figures", inputSchema: INPUT,
      description: "The stored log lines, or the figures, of every host that ships to the monitoring store (docs/guide/monitoring.md). Read only. A row that looks like it holds a secret is left out, and each limit that cut the answer is said. "
        + "detail: true answers JSON." }, monitoring),
  ];
}

async function monitoring(dependencies: ReadDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const now = dependencies.now();
  const read = await askMonitoring(dependencies.board, askOf(toolArguments, now));
  if (isDetailWanted(toolArguments)) return { text: detailText(read, DROPPABLE) };
  const { head, lines } = monitoringText(read);
  return { text: lines.length === 0 ? head : fitLines(head, lines, { limit: CONCISE_BYTES, fromEnd: read.lines !== undefined }) };
}

/** The ask `toolArguments` name at `now`. THROWS a sentence for an argument it does not take. */
function askOf(toolArguments: Arguments, now: number): MonitoringAsk {
  const read = optionalText(toolArguments, "read");
  if (read !== "logs" && read !== "figures") throw new Error("read must be logs or figures");
  const texts = Object.fromEntries((["host", "unit", "level", "match", "query"] as const).map((name) => [name, optionalText(toolArguments, name)]));
  return { read, ...texts, limit: optionalPositive(toolArguments, "limit")?.toString(), step: optionalPositive(toolArguments, "step")?.toString(),
    since: timeArgument(toolArguments, "since", now), until: timeArgument(toolArguments, "until", now) };
}

/** What `board` answers the ask of `read` with its other `fields`. */
export async function askMonitoring(board: BoardClient, { read, ...fields }: MonitoringAsk): Promise<MonitoringRead> {
  const given = Object.entries(fields).filter(([, value]) => value !== undefined).map(([name, value]) => [name, String(value)]);
  const query = new URLSearchParams([["kind", read === "logs" ? "lines" : "figures"], ...given]);
  return (await board.read(`/api/monitoring/read?${query.toString()}`)) as MonitoringRead;
}
