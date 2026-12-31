// @ts-check
/** The two folders the `primary` entry of a parsed host file names. PURE: `../project/project-config.ts` reads the file and hands the parsed value in. */
import { isAbsolute } from "node:path";

import type { HomeProject } from "../project/project-config.types.ts";
import { describe, isObject, ProjectDeclarationRefusalError, requiredString } from "./declaration-field-reads.ts";

/** A project whose settings sit inside its `checkout`, as every project's did before HEY-2. */
export const oneFolder = (checkout: string): HomeProject => ({ checkout, settings: checkout });

/** The two folders the primary entry of the parsed host file `host` names, each refused by field name when it is not an absolute path; `hostPath` is the file's path, for the refusal. */
export function primaryEntryFolders(host: unknown, hostPath: string): HomeProject {
  if (!isObject(host)) throw new ProjectDeclarationRefusalError({ field: "primary", reason: `the host file must be a JSON object, not ${describe(host)}`, source: hostPath });
  const primary = requiredString({ holder: host, name: "primary", path: "", source: hostPath });
  const entry = primaryEntryOf(host, primary, hostPath);
  const checkout = requiredString({ holder: entry, name: "checkout", path: `projects[${primary}].`, source: hostPath });
  if (!isAbsolute(checkout)) throw new ProjectDeclarationRefusalError({ field: "checkout", reason: `it must be an absolute path, not ${JSON.stringify(checkout)}`, source: hostPath });
  if (!Object.hasOwn(entry, "settings")) return oneFolder(checkout);
  const settings = requiredString({ holder: entry, name: "settings", path: `projects[${primary}].`, source: hostPath });
  if (!isAbsolute(settings)) throw new ProjectDeclarationRefusalError({ field: "settings", reason: `it must be an absolute path, not ${JSON.stringify(settings)}`, source: hostPath });
  return { checkout, settings };
}

function primaryEntryOf(host: Record<string, unknown>, primary: string, hostPath: string): Record<string, unknown> {
  const projects = Array.isArray(host.projects) ? host.projects : [];
  const entry = projects.find((project) => isObject(project) && project.id === primary);
  if (!isObject(entry)) throw new ProjectDeclarationRefusalError({ field: "primary", reason: `\`${primary}\` is not one of \`projects\``, source: hostPath });
  return entry;
}
