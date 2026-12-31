/**
 * How a host's installed tool is read: the release its checkout follows (`toolVersion`), the form its paths must take once a `tool` is installed, and what the host serves (`mode`, HEY-296).
 * A leaf: it imports the release reader of `lib/versions/release-tag.ts`, the field readers of `declaration-fields.ts` and the type of a project.
 */
import { isToolVersion, LATEST } from "../lib/versions/release-tag.ts";
import { HostConfigRefusalError } from "./declaration-fields.ts";
import type { HostProject } from "./projects-and-clones-reading.types.ts";
import type { HostMode, ModeReading, ToolAndSource } from "./tool-and-mode-reading.types.ts";

export const HOST_MODES: readonly HostMode[] = Object.freeze(["org", "tickets"]);

/** A path a unit line can carry as one argument: nothing systemd splits on, expands (`%`, `$`) or unquotes. */
export const UNIT_SAFE_PATH = /^[A-Za-z0-9_./@+:=,-]+$/;

/** The `mode` that `host`, the file read from `source`, declares, or no key at all, so a host that declares none parses as it did. */
export function readMode(host: Record<string, unknown>, source: string): ModeReading {
  if (host.mode === undefined) return {};
  if (!HOST_MODES.includes(host.mode as HostMode)) {
    throw new HostConfigRefusalError("mode", `${JSON.stringify(host.mode)} is not one of ${HOST_MODES.map((mode) => `"${mode}"`).join(", ")}`, { source });
  }
  return { mode: host.mode as HostMode };
}

/**
 * WHICH RELEASE THE TOOL'S CHECKOUT FOLLOWS (#3443): `"latest"` (the newest release tag, and the default) or one `vX.Y.Z`, which pins the host there -- the whole
 * of a rollback. Anything else is REFUSED by name, a branch (`main`) and a bare `0.7.8` and `""` included, because `update-tool` would otherwise have to decide what
 * they meant. Named without a `tool` it is refused too: there is no checkout for it to pin, so it would be a pin that quietly pinned nothing.
 * @param host the declaration's parsed object
 * @param tool the tool's path, when the host names one
 * @param source the file the value came from
 * @returns the URL as written
 */
export function readToolVersion(host: Record<string, unknown>, tool: string | undefined, source: string): string {
  if (!Object.hasOwn(host, "toolVersion")) return LATEST;
  if (tool === undefined) throw new HostConfigRefusalError("toolVersion", "it pins the tool's checkout, and this host names no `tool`", { source });
  if (!isToolVersion(host.toolVersion)) {
    throw new HostConfigRefusalError("toolVersion", `it must be "${LATEST}" or a release tag like "v0.7.8", not ${JSON.stringify(host.toolVersion)}`, { source });
  }
  return (host.toolVersion as string);
}

/**
 * WHAT DECISION 3'S INSTALLED FORM NEEDS OF THE PATHS, checked at the declaration and before any unit is rendered. The tool is "never
 * run from inside a product checkout": a `tool` that is a project's checkout, or under one, would have `update-tool` detach that
 * checkout at the tool's `main`, the one thing "never touches a project's checkout" forbids. And the tool's path and every checkout
 * are written into `WorkingDirectory=` and `ExecStartPre=` lines, where a space or a `%` would change what runs.
 * @param tool the tool's path
 * @param projects the projects the host serves
 * @param source the file the value came from
 */
export function checkToolForm(tool: string, projects: HostProject[], source: string) {
  if (!UNIT_SAFE_PATH.test(tool)) throw new HostConfigRefusalError("tool", `it is written into unit lines, so it may not hold a space or a systemd specifier, not ${JSON.stringify(tool)}`, { source });
  for (const [index, project] of projects.entries()) checkProjectForm(project, index, { tool, source });
}

/**
 * Refuses a project whose checkout or settings root would break a unit line, or that the tool is installed inside.
 * @param project the project as declared
 * @param index the project's place in the list
 * @param form the tool's path, and the file the value came from
 * @param form.tool the tool's path
 * @param form.source the file the value came from
 */
function checkProjectForm(project: HostProject, index: number, form: ToolAndSource): void {
  const { id, checkout, settings } = project;
  const { tool, source } = form;
  if (!UNIT_SAFE_PATH.test(checkout)) throw new HostConfigRefusalError(`projects[${index}].checkout`, `it is written into a unit line once \`tool\` is set, so it may not hold a space or a systemd specifier, not ${JSON.stringify(checkout)}`, { source });
  if (settings !== undefined && !UNIT_SAFE_PATH.test(settings)) throw new HostConfigRefusalError(`projects[${index}].settings`, `it is written into a unit line once \`tool\` is set, so it may not hold a space or a systemd specifier, not ${JSON.stringify(settings)}`, { source });
  if (tool === checkout || tool.startsWith(`${checkout}/`)) {
    throw new HostConfigRefusalError("tool", `it is inside the checkout of project \`${id}\` (${checkout}); the tool is installed beside the projects it serves, never in one`, { source });
  }
}
