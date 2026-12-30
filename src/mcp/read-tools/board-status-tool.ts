/** `board_status`: the board and its host, concise or whole. */
import type { ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import { readBoardSignals, readConfig, readHealth, readHost, readQueue, requestText } from "../board/board-reads.ts";
import { detailText, FINISHED_PAGE } from "../cap.ts";
import type { TrimmableList } from "../cap.types.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { DETAIL_SCHEMA, isDetailWanted, objectSchema, optionalText } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import { dropFirst, finishedAsk, queueDetail } from "./board-status-runs.ts";
import { readTool } from "./read-tool.ts";
import type { ReadDependencies } from "./read-tool.types.ts";
import { settled, within } from "./settled-reads.ts";
import { statusText } from "./status-text.ts";

/** The longest `board_status` waits for the host's health (A11-478): the board thread answers `/api/host`, and a status must not wait on a busy board thread for the queue it already has. */
export const HOST_READ_MS = 5000;

const BOARD_RUNS: TrimmableList = {
  path: ["queue", "entries"], drop: dropFirst, keyOf: (entry) => (entry as ViewEntry).ticket.key,
  get: () => "ticket with each key under keys",
};

export function boardStatusTool(dependencies: ReadDependencies): Tool {
  return readTool(dependencies, { name: "board_status", title: "Board status", inputSchema: objectSchema({ detail: DETAIL_SCHEMA,
      finished: { type: "boolean", description: `with detail: true, also list finished runs, ${FINISHED_PAGE} a page, newest finished first; the detail leaves them out otherwise and counts them under finishedRuns` },
      page: { type: "integer", minimum: 1, description: "with finished: true, which page of finished runs; 1 when not given" },
      request: { type: "string", description: "a new-ticket request's id: answer that request alone, whole, with its full text" } }),
      description: "Whether the atomaut board is up, its version, slots used and free, whether it is paused, running and queued counts, why the board holds every queued run on purpose when it does, why each queued new-ticket, check, publish and deciding run waits, and why each queued ticket is not starting, the last hour's failed outside calls, loop holds and watchdog restarts, how many repositories send their GitHub changes by webhook and how many are polled, when a run last started, "
        + "and the host: its load against its cores, each atomaut service's state, the deployed version against the newest release, and when auto-update last ran." }, boardStatus);
}

/**
 * The host's health read of `board`, given HOST_READ_MS to answer, or a failure that says why.
 * @param board the board to read the host from
 */
const hostReadOf = (board: BoardClient) => settled(within(readHost(board), HOST_READ_MS));

/**
 * `board_status`: whether the board is up, its version, slots, pause, runs and why each queued one waits, the last hour's failures, the last start, and the host's health (A11-478).
 * @param dependencies the board and the clock
 * @param commandArguments the tool's arguments
 */
async function boardStatus(dependencies: ReadDependencies, commandArguments: Arguments): Promise<ToolAnswer> {
  const ask = finishedAsk(commandArguments);
  const [queue, config, health, host, signals] = await Promise.all([settled(readQueue(dependencies.board)), settled(readConfig(dependencies.board)), settled(readHealth(dependencies.board)), hostReadOf(dependencies.board), settled(readBoardSignals(dependencies.board))]);
  if (queue.value === null) return { text: `Board: not answering: ${queue.failure}` };
  const request = optionalText(commandArguments, "request");
  if (request !== undefined) return { text: requestText(queue.value, request) };
  if (isDetailWanted(commandArguments)) {
    return { text: detailText({ ...queueDetail(queue.value, ask), config: config.value, health: health.value, host: host.value }, [BOARD_RUNS], "board_status without detail, or ticket with a run's key") };
  }
  return { text: statusText({ queue: queue.value, config: config.value, health: health.value, healthFailure: health.failure, host: host.value, hostFailure: host.failure, signals: signals.value?.signals ?? null }, dependencies.now()) };
}
