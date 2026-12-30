// @ts-check
/** The action tools, each in a module of `action-tools/`: this file says which there are, and in what order. */
import type { ActionDependencies } from "./action-tools/action-tool.types.ts";
import { addDecisionTool } from "./action-tools/add-decision-tool.ts";
import { closeTool } from "./action-tools/close-tool.ts";
import { dismissTool } from "./action-tools/dismiss-tool.ts";
import { pauseTool, unpauseTool } from "./action-tools/pause-tools.ts";
import { queueTool } from "./action-tools/queue-tool.ts";
import { removeTool } from "./action-tools/remove-tool.ts";
import { runRouteTools, stopTool } from "./action-tools/run-route-tools.ts";
import { answerSessionAskTool } from "./action-tools/session-ask-tool.ts";
import type { Tool } from "./protocol.types.ts";

/**
 * The action tools, over `dependencies`.
 * @param dependencies the board the tools call
 * Each action calls the route the page's button calls, and a refusal is the route's own sentence, unchanged.
 */
export function actionTools(dependencies: ActionDependencies): Tool[] {
  return [...runTools(dependencies), ...removalAndBoardTools(dependencies)];
}

function runTools(dependencies: ActionDependencies): Tool[] {
  return [
    answerSessionAskTool(dependencies),
    queueTool(dependencies),
    ...runRouteTools(dependencies),
    stopTool(dependencies),
  ];
}

function removalAndBoardTools(dependencies: ActionDependencies): Tool[] {
  return [
    removeTool(dependencies),
    dismissTool(dependencies),
    closeTool(dependencies),
    pauseTool(dependencies),
    unpauseTool(dependencies),
    addDecisionTool(dependencies),
  ];
}
