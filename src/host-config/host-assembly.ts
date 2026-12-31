/** The host declaration put together from its parsed object: the schema and the primary project are checked, then each block is read by its reader. */
import type { HostConfig } from "../host/host-config.types.ts";
import { SUPPORTED_SCHEMA } from "../project/project-config.ts";
import { readGh } from "./code-host-reading.ts";
import { HostConfigRefusalError, isObject, optionalPath, requiredPath, requiredString } from "./declaration-fields.ts";
import { readEvents } from "./events-declaration.ts";
import { readGithub } from "./github-identity.ts";
import type { AssembledParts, CheckoutFields, HostSpineParts } from "./host-assembly.types.ts";
import { readClones } from "./projects-and-clones-reading.ts";
import type { HostProject } from "./projects-and-clones-reading.types.ts";
import { checkToolForm, readMode, readToolVersion } from "./tool-and-mode-reading.ts";
import { readTriage } from "./triage-declaration.ts";

/**
 * @param host the declaration's parsed object
 * @param source the file the value came from
 */
export function refuseUnknownSchema(host: Record<string, unknown>, source: string): void {
  if (host.schema !== SUPPORTED_SCHEMA) {
    throw new HostConfigRefusalError("schema", `${JSON.stringify(host.schema)} is not a schema this reader knows (${SUPPORTED_SCHEMA})`, { source });
  }
}

/**
 * @param host the declaration's parsed object
 * @param projects the projects the host serves
 * @param source the file the value came from
 * @returns the primary project's id, which is one of the projects
 */
export function readPrimary(host: Record<string, unknown>, projects: HostProject[], source: string): string {
  const primary = requiredString({ from: host, name: "primary", at: "", source });
  if (projects.every((project) => project.id !== primary)) {
    throw new HostConfigRefusalError("primary", `\`${primary}\` is not one of \`projects\``, { source });
  }
  return primary;
}

/**
 * @param host the declaration's parsed object
 * @param projects the projects the host serves, which the tool's path must not sit in
 * @param source the file the value came from
 * @returns the tool, its release, the state directory and the clones, each only when declared
 */
export function readCheckouts(host: Record<string, unknown>, projects: HostProject[], source: string): CheckoutFields {
  const tool = optionalPath({ from: host, name: "tool", at: "", source });
  const stateDirectory = optionalPath({ from: host, name: "stateDir", at: "", source });
  const toolVersion = readToolVersion(host, tool, source);
  const clones = readClones(host, source);
  if (tool !== undefined) checkToolForm(tool, projects, source);
  return {
    ...(tool !== undefined && { tool, toolVersion }),
    ...(stateDirectory !== undefined && { stateDir: stateDirectory }),
    ...(clones !== undefined && { clones }),
  };
}

/**
 * The host's declaration, from the fields read before it: the spine, then the checkout fields, then the rest.
 * @param host the declaration's parsed object
 * @param source the file the value came from
 * @param spine the primary project, the projects and the checkout fields read before
 * @param spine.primary the primary project's id
 * @param spine.projects the projects the host serves
 * @param spine.checkouts the tool, state directory and clones, each when declared
 */
export function assembleHostConfig(host: Record<string, unknown>, source: string, { primary, projects, checkouts }: AssembledParts): Readonly<HostConfig> {
  return Object.freeze({
    ...readHostSpine(host, source, { primary, projects }),
    ...checkouts,
    ...readHostTail(host, source),
  });
}

/**
 * The home and binary directories and the code host, read in that order, with the primary project and the projects already read.
 * @param host the declaration's parsed object
 * @param source the file the value came from
 * @param spine the primary project and the projects
 * @param spine.primary the primary project's id
 * @param spine.projects the projects the host serves
 */
function readHostSpine(host: Record<string, unknown>, source: string, { primary, projects }: HostSpineParts) {
  const home = requiredPath({ from: host, name: "home", at: "", source });
  const binDirectory = requiredPath({ from: host, name: "binDir", at: "", source });
  return {
    schema: SUPPORTED_SCHEMA,
    home,
    binDir: binDirectory,
    primary,
    projects,
    gh: readGh(host, source),
  };
}

/**
 * The declaration's last fields: its mode, whether it serves tickets, its triage, its events and its GitHub identities.
 * @param host the declaration's parsed object
 * @param source the file the value came from
 */
function readHostTail(host: Record<string, unknown>, source: string) {
  return {
    ...readMode(host, source),
    ...(isObject(host.tickets) && { servesTickets: true as const }),
    triage: readTriage(host, source),
    events: readEvents(host, source),
    github: readGithub(host, source),
  };
}
