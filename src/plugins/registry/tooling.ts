/** The `tooling` a manifest declares: MCP servers, connectors, skills, renamed tools and the writer's place. */

import { type Concern } from "../concerns.ts";
import type { TrackerWriting } from "../contracts/tracker-records.types.ts";
import { NO_TOOLING } from "../manifest.ts";
import type { Tooling } from "../manifest.types.ts";
import type { ToolingInputs } from "../registry.types.ts";
import { renamedToolsRefusal } from "../renamed-tools.ts";
import type { RenamedTools } from "../renamed-tools.types.ts";
import { writerOf } from "./tracker-writer.ts";
import { isObject, isStrings } from "./value-shapes.ts";

/**
 * The tooling a manifest declares, or the reason it is wrong. An absent field is none. A `writer` is a tracker's only.
 * @param declared the manifest's `tooling` field, as declared
 * @param concern the manifest's concern
 */
export function toolingOf(declared: unknown, concern: Concern): Tooling | string {
  if (declared === undefined) return NO_TOOLING;
  if (!isObject(declared)) return "agentOrg.tooling must be an object of mcpServers, connectors and skills";
  const { mcpServers = [], connectors = [], skills = [], connectorServers, writer, renamedTools } = declared;
  if (!isStrings(mcpServers)) return "agentOrg.tooling.mcpServers must be a list of server names";
  if (!isStrings(connectors) || connectors.some((pattern) => !pattern.startsWith("^mcp__"))) return "agentOrg.tooling.connectors must be a list of patterns anchored at \"^mcp__\"";
  if (!isStrings(skills)) return "agentOrg.tooling.skills must be a list of Claude Code skill names";
  if (connectorServers !== undefined && !isStrings(connectorServers)) return "agentOrg.tooling.connectorServers must be a list of server names";
  const tooling = toolingWithWriter({ mcpServers, connectors, skills, connectorServers, writer, concern });
  return typeof tooling === "string" || renamedTools === undefined ? tooling : toolingWithRenames(tooling, renamedTools, concern);
}

/**
 * The `tooling` with its `renamedTools` settled: a tracker's by its `concern`, or the reason they are wrong.
 * @param tooling the tooling, settled except for its renames
 * @param renamedTools the manifest's `renamedTools` field, as declared
 * @param concern the manifest's concern
 */
function toolingWithRenames(tooling: Tooling, renamedTools: unknown, concern: Concern): Tooling | string {
  if (concern !== "tracker") return `agentOrg.tooling.renamedTools is a tracker's: a ${concern} plugin's tools are not judged by name`;
  return renamedToolsRefusal(renamedTools) ?? { ...tooling, renamedTools: renamedTools as RenamedTools };
}

/**
 * The tooling with its `writer` settled: the lists as validated, plus the writer when the manifest
 * declares one -- a tracker's, or the reason it is wrong for this concern.
 *
 * @param lists the validated lists and the declared writer
 * @param lists.mcpServers the validated MCP server names
 * @param lists.connectors the validated connector patterns
 * @param lists.skills the validated skill names
 * @param lists.connectorServers the validated connector server names, or undefined for none
 * @param lists.writer the declared `writer`, or undefined for none
 * @param lists.concern the manifest's concern, which decides whether a writer is allowed
 * @returns the tooling, or the writer's reason
 */
function toolingWithWriter({ mcpServers, connectors, skills, connectorServers, writer, concern }: ToolingInputs): Tooling | string {
  if (writer === undefined) return { mcpServers, connectors, skills, ...(connectorServers !== undefined && { connectorServers }) };
  const written = trackerWriterOf(writer, concern);
  if (typeof written === "string") return written;
  return { mcpServers, connectors, skills, ...(connectorServers !== undefined && { connectorServers }), writer: written };
}

/**
 * The `writer` a tracker's tooling declares, or the reason it is wrong: only a tracker's tooling files tickets.
 *
 * @param writer the declared `writer`, as the manifest holds it
 * @param concern the manifest's concern, which decides whether a writer is allowed
 * @returns the writer's data, or the reason it is wrong
 */
function trackerWriterOf(writer: unknown, concern: Concern): TrackerWriting | string {
  if (concern !== "tracker") return `agentOrg.tooling.writer is a tracker's: ${concern} plugins file no tickets`;
  if (!isObject(writer)) return "agentOrg.tooling.writer must be an object";
  return writerOf(writer);
}
