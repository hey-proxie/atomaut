/** What every action tool is made of: the hints it declares, how a refusal is answered, and the schema of a confirmed action on one ticket. */
import { answerOrRefusal } from "../protocol.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { CONFIRM_SCHEMA, KEY_SCHEMA, objectSchema } from "../tool-arguments.ts";
import type { ToolRun } from "./action-tool.types.ts";

export const refused = (text: string): ToolAnswer => ({ text, isError: true });

/** MCP's hints for a tool that changes the board's state but stops and removes nothing. */
export const CHANGES = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

/** MCP's hints for a tool that stops or removes work, or types into a worker. */
export const DESTROYS = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;

export const KEY_CONFIRM = objectSchema({ key: KEY_SCHEMA, confirm: CONFIRM_SCHEMA }, ["key", "confirm"]);

/**
 * An action whose every failure is the board's own sentence, answered as a refusal.
 * @param spec the tool's name, title, hints, description and input schema
 * @param run what the call does with its arguments
 */
export function actionTool(spec: Omit<Tool, "call">, run: ToolRun): Tool {
  return { ...spec, call: (toolArguments) => answerOrRefusal(() => run(toolArguments)) };
}
