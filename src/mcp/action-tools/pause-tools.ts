/** `pause` and `unpause`: whether the board starts queued runs. */
import type { QueueRead } from "../board/board-reads.types.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { CONFIRM_SCHEMA, confirmRefusal, objectSchema } from "../tool-arguments.ts";
import { actionTool,CHANGES, DESTROYS } from "./action-tool.ts";
import type { ActionDependencies } from "./action-tool.types.ts";
import type { PausedBody,PauseWording } from "./pause-tools.types.ts";

/**
 * `pause(confirm)`: the board starts no new run while it holds.
 * @param dependencies the board the tools call
 */
const pauseBoard = (dependencies: ActionDependencies): Promise<ToolAnswer> => sendPaused(dependencies, { paused: true }, (queued) => `paused the board: it starts no new run; ${queued} queued`);

/**
 * Send the board's pause as `body` says, and answer `said` of how many runs are queued after it.
 * @param dependencies the board the tools call
 */
async function sendPaused(dependencies: ActionDependencies, body: PausedBody, said: PauseWording): Promise<ToolAnswer> {
  const queue = (await dependencies.board.send("/api/paused", body)) as QueueRead;
  return { text: said(queue.entries?.filter(({ phase }) => phase === "queued").length ?? 0) };
}

/**
 * `unpause()`: the board starts queued runs again.
 * @param dependencies the board the tools call
 */
const unpauseBoard = (dependencies: ActionDependencies): Promise<ToolAnswer> => sendPaused(dependencies, { paused: false }, (queued) => `unpaused the board: it starts queued runs again; ${queued} queued`);

export function pauseTool(dependencies: ActionDependencies): Tool {
  return actionTool({ name: "pause", title: "Pause the board", annotations: DESTROYS, inputSchema: objectSchema({ confirm: CONFIRM_SCHEMA }, ["confirm"]),
    description: "Pause the board: it starts no new run until unpaused; runs under way go on. Needs confirm: true." }, async (toolArguments) => confirmRefusal(toolArguments, "pausing the board") ?? pauseBoard(dependencies));
}

export function unpauseTool(dependencies: ActionDependencies): Tool {
  return actionTool({ name: "unpause", title: "Unpause the board", annotations: CHANGES, inputSchema: objectSchema({}),
    description: "Unpause the board: it starts queued runs again." }, () => unpauseBoard(dependencies));
}
