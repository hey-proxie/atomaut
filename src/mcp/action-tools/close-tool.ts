/** `close`: close the workspace a parked run still holds. */
import { isParked } from "../../ticket-mode/board-view/waits/crashed-blockers.ts";
import { queueToContinue } from "../../ticket-mode/queue/steps/queue-next-step.ts";
import { readEntry } from "../board/board-reads.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { confirmRefusal, keyArgument } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import { actionTool, DESTROYS, KEY_CONFIRM, refused } from "./action-tool.ts";
import type { ActionDependencies } from "./action-tool.types.ts";
import { runAction } from "./run-action.ts";

export function closeTool(dependencies: ActionDependencies): Tool {
  return actionTool({ name: "close", title: "Close a parked run", annotations: DESTROYS, inputSchema: KEY_CONFIRM,
    description: "Close the workspace a finished run still holds, as the card's Close does: the run, its outcome and its worktrees stay, and the pane's last screen is gone. Use it when `retry` is refused because the run still holds its workspace; `retry` closes the workspace of a run that stopped at its plan by itself. "
      + "Needs confirm: true." }, (toolArguments) => close(dependencies, toolArguments));
}

/**
 * `close(key, confirm)`: close the workspace of a parked run; refused for any other run, which the board's route would answer as done with nothing closed.
 *
 * @param dependencies the board
 * @param toolArguments the call's arguments
 */
async function close(dependencies: ActionDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const key = keyArgument(toolArguments);
  const unconfirmed = confirmRefusal(toolArguments, `closing ${key}'s workspace`);
  if (unconfirmed !== null) return unconfirmed;
  const { entry } = await readEntry(dependencies.board, key);
  const queue = queueToContinue(entry);
  if (!isParked(entry)) return refused(`refused: ${key} holds no finished run's workspace to close: its run is ${entry.phase}${entry.workspace === undefined ? ", with no workspace" : ""}${queue === null ? "" : `; ${queue}`}`);
  return runAction(dependencies, { key, verb: "close", done: "closed the workspace of" });
}
