/**
 * `atomaut mcp`'s set_max (HEY-447): how many runs the board works at once, set through the route the Settings page's number posts to (`POST /api/max`).
 *
 * The board keeps its own number in `queue.json`, which wins over the host file's `tickets.max` from then on; `board_status` says which is in force. It is the person's: the ticket hook refuses it to every run under any server name (`tool-names.ts`).
 */
import { actionTool, CHANGES } from "../action-tools/action-tool.ts";
import type { ActionDependencies } from "../action-tools/action-tool.types.ts";
import { readQueue } from "../board/board-reads.ts";
import type { QueueRead } from "../board/board-reads.types.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { CONFIRM_SCHEMA, confirmRefusal, objectSchema } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import type { MaxBody } from "./max-tool.types.ts";

const MAX_SCHEMA = { type: "integer", minimum: 1, description: "how many runs the board works at once, a whole number of 1 or more" } as const;

/**
 * The set_max tool.
 * @param dependencies the board it sets the number on
 */
export function maxTools(dependencies: ActionDependencies): Tool[] {
  return [
    actionTool({ name: "set_max", title: "Set how many runs work at once", annotations: CHANGES, inputSchema: objectSchema({ max: MAX_SCHEMA, confirm: CONFIRM_SCHEMA }, ["max", "confirm"]),
      description: "Set how many runs the board works at once, as the number on its Settings page does. The board saves it, and it wins over tickets.max from then on. A run that only waits holds no slot, so more runs can be live than this number. "
        + "Lowering it stops no run: nothing new starts until the board is under it. With every place taken, one round on an open pull request may start above it. Needs confirm: true." }, (arguments_) => setBoardMax(dependencies, arguments_)),
  ];
}

/**
 * `set_max(max, confirm)`: refused before anything is sent unless `max` is a whole number of 1 or more and the call is confirmed; says so and sends nothing when the number is already in force.
 * @param dependencies the board
 * @param arguments_ the call's arguments
 */
async function setBoardMax(dependencies: ActionDependencies, arguments_: Arguments): Promise<ToolAnswer> {
  const max = arguments_.max;
  if (typeof max !== "number" || !Number.isSafeInteger(max) || max < 1) throw new Error("max must be a whole number of 1 or more");
  const unconfirmed = confirmRefusal(arguments_, `setting how many runs work at once to ${max}`);
  if (unconfirmed !== null) return unconfirmed;
  const before = await readQueue(dependencies.board);
  if (before.max === max) return { text: `max is ${max} already, so nothing was sent; ${queuedWords(before)}` };
  const body: MaxBody = { max, by: "set_max" };
  const after = (await dependencies.board.send("/api/max", body)) as QueueRead;
  return { text: `set max from ${before.max} to ${after.max}; ${queuedWords(after)}` };
}

const queuedWords = (queue: QueueRead): string => `${queue.entries.filter(({ phase }) => phase === "queued").length} queued`;
