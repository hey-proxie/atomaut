// @ts-check
/**
 * Relative imports only, like `work-gate.ts` and `region-paths.ts`: this module is on both files' import graph and both must run before any `pnpm install` or build.
 * Keep this file free of top-level await: Node 22 loads it through `require`, which cannot wait for one.
 * `GROUPS`, `declareCause` and the combinators live in the leaf `cause-shape.ts` and are only re-exported here, because a plugin importing them from this file would import this file back, a cycle.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { HOME_PROJECT, oneFolder, ProjectDeclarationRefusalError, TICKET_ONLY_CHECKOUT } from "../project/project-config.ts";
import type { HomeProject } from "../project/project-config.types.ts";
import { CLAIMED_ROW_CAUSES } from "./cause-declaration/claimed-row-causes.ts";
import { HOST_AND_ORG_CAUSES } from "./cause-declaration/host-and-org-causes.ts";
import { PULL_REQUEST_CAUSES } from "./cause-declaration/pull-request-causes.ts";
import { QUEUE_CAUSES } from "./cause-declaration/queue-causes.ts";
import { causesOf, type declareCause, declaredCauses, profilesOf } from "./cause-shape.ts";
export { CauseDeclarationRefusalError, causesOf, declareCause, declaredCauses, GROUPS, profilesOf } from "./cause-shape.ts";

const SOURCE = ".agent-org/project.json";
const require = createRequire(import.meta.url);

/**
 * The project's own cause declarations, loaded from the plugin its settings name. It is a plugin rather than the tool's code because deciding when `fleet-batch-due` fires runs project code; a project with no such file gets no plugin and no extra cause.
 * It uses `require`, not `import`, because `declared-walk-scope.test.ts` refuses a computed `import()` inside a declaring guard's closure and cannot see the ESM loader's reads.
 * The settings are read under the settings root, but the plugin is project code that imports the project's own modules, so it is read from the checkout even when the settings live apart from it.
 * It reads the settings file again rather than teaching `project-config.ts`'s strict reader a field it does not otherwise need, as `project-vocabulary.ts` does.
 * @param where the project's checkout (one folder), or both its folders
 * @returns the causes the plugin declares, or none when the project has no plugin
 */
export function projectCauseDeclarations(where: string | Readonly<HomeProject> = HOME_PROJECT): ReturnType<typeof declareCause>[] {
  const { checkout, settings } = typeof where === "string" ? oneFolder(where) : where;
  if (settings === TICKET_ONLY_CHECKOUT) return [];
  const path = `${settings}/${SOURCE}`;
  const modulePath = parseProjectCauseModule(readSettingsDocument(path));
  if (modulePath === undefined) return [];
  return loadCauseDeclarations(join(checkout, ".agent-org", modulePath), path);
}

function readSettingsDocument(path: string): unknown {
  return parseSettingsText(path, readSettingsText(path));
}

function readSettingsText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    throw new ProjectDeclarationRefusalError({ field: "(file)", reason: "the declaration cannot be read", source: path }, { cause: error });
  }
}

function parseSettingsText(path: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new ProjectDeclarationRefusalError({ field: "(file)", reason: "it is not valid JSON", source: path }, { cause: error });
  }
}

function loadCauseDeclarations(resolved: string, path: string): ReturnType<typeof declareCause>[] {
  const imported = require(resolved);
  if (!Array.isArray(imported.causeDeclarations)) {
    throw new ProjectDeclarationRefusalError({ field: "causes.module", reason: `${resolved} must export a \`causeDeclarations\` array`, source: path });
  }
  return imported.causeDeclarations;
}

/**
 * Reads the `causes` key of the parsed settings document. An absent key reads as no plugin, so a project with no fleet, lab or corpus loses no other rule.
 * @param parsed the whole parsed JSON document
 * @returns the plugin module's path, relative to `.agent-org/`
 */
export function parseProjectCauseModule(parsed: unknown): string | undefined {
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new ProjectDeclarationRefusalError({ field: "(file)", reason: "it must be a JSON object", source: SOURCE });
  }
  const holder = (parsed as Record<string, unknown>);
  if (!Object.hasOwn(holder, "causes")) return undefined;
  const module = causesObjectOf(holder).module;
  if (typeof module !== "string" || module === "") {
    throw new ProjectDeclarationRefusalError({ field: "causes.module", reason: "it must be a non-empty string", source: SOURCE });
  }
  return module;
}

function causesObjectOf(holder: Record<string, unknown>): Record<string, unknown> {
  const causes = holder.causes;
  if (typeof causes !== "object" || causes === null || Array.isArray(causes)) {
    throw new ProjectDeclarationRefusalError({ field: "causes", reason: `it must be an object, not ${Array.isArray(causes) ? "an array" : typeof causes}`, source: SOURCE });
  }
  return causes as Record<string, unknown>;
}

/**
 * The causes the tool declares itself, every one except `fleet-batch-due`, which a project supplies as a plugin. Each `why` names the routing decision its cause encodes, and the profiles follow `.claude/rules/agent-practices.md`.
 * Why each cause has its model, effort and group is in `docs/cause-profiles.md`: read a cause's entry there before you change it.
 */
export const TOOL_CAUSE_DECLARATIONS = Object.freeze([
  ...PULL_REQUEST_CAUSES, ...QUEUE_CAUSES, ...CLAIMED_ROW_CAUSES, ...HOST_AND_ORG_CAUSES,
]);

/** Every cause this project and the tool together declare, computed once at import time. */
const DECLARED = declaredCauses([...TOOL_CAUSE_DECLARATIONS], projectCauseDeclarations());

/** The causes this gate can emit. The matrix validates against this list, never a copy. */
export const CAUSES = causesOf(DECLARED);
/** CAUSE -> the worker that should take it, kind/model/effort/why. See `worker-profile.ts`. */
export const PROFILES = profilesOf(DECLARED);
