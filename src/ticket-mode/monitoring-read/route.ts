/**
 * The board's one read of the monitoring store's log lines and figures (HEY-592): `GET /api/monitoring/read?kind=lines|figures&…`, which `atomaut monitoring` and the MCP's `monitoring` read.
 *
 * Read only. A board with `tickets.monitoring.logs` asks its stores itself, with the door's own reads and limits and no floor. A board with `metrics` and no `logs` asks the read door there. With neither it
 * answers 404. It takes no store address and no raw LogsQL from a caller. The ticket hook refuses a run that calls this path itself.
 * @module
 */
import { refusal } from "../../monitoring/read-door/answers.ts";
import { windowOf } from "../../monitoring/read-door/asked.ts";
import type { ReadAnswer, StoreInput } from "../../monitoring/read-door/door.types.ts";
import { figuresRead } from "../../monitoring/read-door/figures/figures.ts";
import { DOOR_LIMITS } from "../../monitoring/read-door/limits.ts";
import { linesAsk } from "../../monitoring/read-door/log-reads/lines-ask.ts";
import { storedLines } from "../../monitoring/read-door/log-reads/stored-lines.ts";
import type { Answer } from "../board-routes/index.types.ts";
import { askDoor, DoorUnreadError } from "./door-client.ts";
import type { DoorAnswer } from "./door-client.types.ts";
import type { MonitoringReadDependencies, MonitoringReadKind, MonitoringReadRequest } from "./route.types.ts";
import { safeWords, scrubbed } from "./scrub.ts";

/** The parameters each read takes: nothing else of a caller's query is passed on. */
const PARAMETERS: Readonly<Record<MonitoringReadKind, readonly string[]>> = {
  lines: ["host", "unit", "level", "match", "since", "until", "limit"],
  figures: ["query", "since", "until", "step"],
};
/** The statuses of the door that say something of the ask or of its moment; any other is the board's 502. */
const PASSED_ON: ReadonlySet<number> = new Set([400, 502, 503]);

const refuse = (status: number, error: string): Answer => [status, { error }];

/** `GET /api/monitoring/read` (the `method` and `path`), with `query`, read through `dependencies`. Undefined for any other request. */
export async function monitoringReadRoute(dependencies: MonitoringReadDependencies, { method, path, query }: MonitoringReadRequest): Promise<Answer | undefined> {
  if (method !== "GET" || path !== "/api/monitoring/read") return undefined;
  const kind = query.get("kind");
  if (kind !== "lines" && kind !== "figures") return refuse(400, "kind is lines or figures");
  const parameters = new URLSearchParams([...query].filter(([name]) => PARAMETERS[kind].includes(name)));
  return answerOf(dependencies, kind, parameters);
}

function answerOf(dependencies: MonitoringReadDependencies, kind: MonitoringReadKind, parameters: URLSearchParams): Promise<Answer> {
  const { monitoringLogs: logs, monitoringMetrics: metrics } = dependencies;
  if (logs !== undefined) return storeAnswer(dependencies, kind, parameters);
  if (metrics !== undefined) return doorAnswer(metrics, kind, parameters);
  return Promise.resolve(refuse(404, "this board has no monitoring store (tickets.monitoring.logs or metrics, docs/guide/monitoring.md)"));
}

/** What the stores of this host answer to the read `kind` with `parameters`, asked as the door asks them, over the logs and metrics addresses of `dependencies` at the time its `now` says. */
async function storeAnswer(dependencies: MonitoringReadDependencies, kind: MonitoringReadKind, parameters: URLSearchParams): Promise<Answer> {
  const { monitoringLogs = "", monitoringMetrics, now } = dependencies;
  if (kind === "figures" && monitoringMetrics === undefined) return refuse(404, "this board has no figure store (tickets.monitoring.metrics, docs/guide/monitoring.md)");
  const input = { parameters, now: now(), stores: { logs: monitoringLogs, metrics: monitoringMetrics ?? "", write: "" }, limits: DOOR_LIMITS };
  const { status, body } = await (kind === "lines" ? linesOfStore(input) : figuresRead(input));
  return status === 200 ? [200, await scrubbed(body)] : [status, body];
}

/** The lines `input` asks for of this host's store, over the window it names. No floor applies: whoever runs on this host can read its store as it is. */
function linesOfStore(input: StoreInput): Promise<ReadAnswer> {
  const ask = linesAsk(input.parameters);
  if ("error" in ask) return Promise.resolve(refusal(400, ask.error));
  const window = windowOf(input.parameters, input.now);
  if ("error" in window) return Promise.resolve(refusal(400, window.error));
  return storedLines(input, ask, window);
}

/** What the read door at `address` answers to the read `kind` with `parameters`, or why it answers none. */
async function doorAnswer(address: string, kind: MonitoringReadKind, parameters: URLSearchParams): Promise<Answer> {
  try {
    return await passedOn(await askDoor(address, kind, parameters));
  } catch (error) {
    if (error instanceof DoorUnreadError) return refuse(502, error.message);
    throw error;
  }
}

/** The door's answer of `status` and `body` as the board passes it on. */
async function passedOn({ status, body }: DoorAnswer): Promise<Answer> {
  if (status === 200) return [200, await scrubbed(body)];
  return refuse(PASSED_ON.has(status) ? status : 502, safeWords(body["error"]));
}
