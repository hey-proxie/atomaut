/** The `writer` a tracker's tooling declares (contract 1.1, `TrackerWriting`), or the reason it is wrong. */

import { PRIORITIES } from "../contracts/tracker-records.ts";
import type { TrackerWriting } from "../contracts/tracker-records.types.ts";
import type { WriterTools } from "../registry.types.ts";
import { isObject, isStrings, isText } from "./value-shapes.ts";

const doesCompile = (pattern: string): boolean => {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
};

const isAnchoredPattern = (value: unknown): value is string => isText(value) && value.startsWith("^") && value.endsWith("$") && doesCompile(value);
const isRefusedInput = (item: unknown): boolean => isObject(item) && isText(item.input) && isText(item.refusal);
const isCreatedKeyShape = (value: unknown): boolean => isObject(value) && (value.wrapper === null || isText(value.wrapper)) && isStrings(value.fields) && value.fields.length > 0;
const doesNameEveryPriority = (value: unknown): boolean => isObject(value) && PRIORITIES.every((name) => typeof value[name] === "number");

/**
 * The `writer` a tracker's tooling declares (contract 1.1, `TrackerWriting`), or the reason it is wrong.
 * @param declared the manifest's `writer` object, as declared
 */
export function writerOf(declared: Record<string, unknown>): TrackerWriting | string {
  const at = "agentOrg.tooling.writer";
  const { label, createTool, attachTools, filingTools, refusedInputs, attachTicketInput, createdKey, priorities, readTools, briefNote } = declared;
  if (!isText(label) || !isText(briefNote) || !isText(attachTicketInput)) return `${at} must name a label, a briefNote and the attachTicketInput`;
  const tools = writerToolsRefusal({ createTool, attachTools, filingTools });
  if (tools !== null) return tools;
  if (!Array.isArray(refusedInputs) || !refusedInputs.every(isRefusedInput)) return `${at}.refusedInputs must be a list of { input, refusal }`;
  if (!isCreatedKeyShape(createdKey)) return `${at}.createdKey must be { wrapper, fields }`;
  if (!doesNameEveryPriority(priorities)) return `${at}.priorities must give a number for each of ${PRIORITIES.join(", ")}`;
  if (!isStrings(readTools) || readTools.length === 0) return `${at}.readTools must be a list of the tool names the writer reads duplicates with`;
  return { label, createTool: createTool as string, attachTools: attachTools as string[], filingTools: filingTools as string, refusedInputs: refusedInputs as TrackerWriting["refusedInputs"], attachTicketInput, createdKey: createdKey as TrackerWriting["createdKey"], priorities: priorities as TrackerWriting["priorities"], readTools, briefNote };
}

/**
 * Why the writer's granted tools are malformed, or null when they are well formed: the tool names and
 * their `mcp__` prefixes, the filing pattern's anchors, and the filing pattern matching every tool the
 * writer is granted.
 *
 * @param tools the writer's granted tools as the manifest declared them
 * @param tools.createTool the tool that files tickets
 * @param tools.attachTools the tools that attach to tickets
 * @param tools.filingTools the filing pattern
 * @returns the first malformed reason, or null
 */
function writerToolsRefusal({ createTool, attachTools, filingTools }: WriterTools): string | null {
  const at = "agentOrg.tooling.writer";
  if (!isText(createTool) || !createTool.startsWith("mcp__")) return `${at}.createTool must be a tool name starting "mcp__"`;
  if (!isStrings(attachTools) || attachTools.some((tool) => !tool.startsWith("mcp__"))) return `${at}.attachTools must be a list of tool names starting "mcp__"`;
  if (!isAnchoredPattern(filingTools)) return `${at}.filingTools must be a regular expression anchored with ^ and $`;
  const filing = new RegExp(filingTools);
  const ungranted = [createTool, ...attachTools].find((tool) => !filing.test(tool));
  if (ungranted !== undefined) return `${at}.filingTools must match every tool the writer is granted, and does not match ${ungranted}`;
  return null;
}
