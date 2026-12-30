/** `remove`: take a queued run off the queue. */
import { readEntry } from "../board/board-reads.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { CONFIRM_SCHEMA, confirmRefusal, KEY_SCHEMA, keyArgument, objectSchema, optionalText } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import { actionTool,DESTROYS } from "./action-tool.ts";
import type { ActionDependencies } from "./action-tool.types.ts";
import { openPullRefusal, takenOff } from "./taken-off.ts";

const REMOVE_INPUT = objectSchema({ key: KEY_SCHEMA, confirm: CONFIRM_SCHEMA, who: { type: "string", description: "the name the removal is recorded under; a person when left out" } }, ["key", "confirm"]);

export function removeTool(dependencies: ActionDependencies): Tool {
  return actionTool({ name: "remove", title: "Remove a run", annotations: DESTROYS, inputSchema: REMOVE_INPUT,
    description: "Take a queued run off the queue, as the card's Remove does. The board refuses a run that is not queued, and says why: a finished run is dismissed, and a running one is stopped. Needs confirm: true, and is refused while the ticket has an open pull request. The operator run does not queue a removed ticket again until a person queues it." }, (toolArguments) => remove(dependencies, toolArguments));
}

/**
 * `remove(key, confirm)`: take a queued run off the queue; refused while its ticket has an open pull request, which remove would leave with no run to answer it.
 * @param dependencies the board the tools call
 * @param toolArguments the call's arguments
 */
async function remove(dependencies: ActionDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const key = keyArgument(toolArguments);
  const unconfirmed = confirmRefusal(toolArguments, `removing ${key}`);
  if (unconfirmed !== null) return unconfirmed;
  const who = optionalText(toolArguments, "who");
  const { entry } = await readEntry(dependencies.board, key);
  const open = openPullRefusal(entry, "removing", "close or merge it first, or stop the run");
  return open ?? takenOff(dependencies, entry, { verb: "remove", ...(who !== undefined && { body: { who } }) });
}
