/** What every read tool is made of. */
import { answerOrRefusal } from "../protocol.ts";
import type { Tool } from "../protocol.types.ts";
import type { ReadDependencies, ReadRun } from "./read-tool.types.ts";

export const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;

/**
 * A read-only tool whose every failure is the board's own sentence, answered as a refusal.
 * @param dependencies the board and the clock
 * @param spec the tool's name, title, input schema and description
 * @param run the read the tool answers with
 */
export function readTool(dependencies: ReadDependencies, spec: Omit<Tool, "call" | "annotations">, run: ReadRun): Tool {
  return { ...spec, annotations: READ_ONLY, call: (commandArguments) => answerOrRefusal(() => run(dependencies, commandArguments)) };
}
