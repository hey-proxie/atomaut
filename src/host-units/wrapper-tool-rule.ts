import { realpathSync } from "node:fs";
import { join } from "node:path";

import { HostConfigRefusalError } from "../host/host-config.ts";
import { hostPlaceOf } from "../plugins/handed-to-plugins/host-place.ts";
import type { WrapperToolRuleInput } from "./wrapper-tool-rule.types.ts";

/**
 * Why the `gh` wrapper of `host` may not be written by this process, or null when the tool its wrapper would run is the one running (HEY-428).
 * The wrapper mints App tokens with that tool's programs, so a host file that names another checkout would point every `gh` of the host at it.
 * Both sides are compared with links resolved, so the `current` link and the release behind it are one tool. A folder that cannot be resolved is no tool at all.
 * A refusal of a whole install (`target` null, HEY-480) says that nothing was installed, and gives the command that runs the named tool's install as well as the repair of `tool`: a named tool that is older than the installed one refuses that command.
 * @param input what the rule judges
 * @param input.host the host the wrapper is rendered from
 * @param input.hostFile the file that declares the host
 * @param input.target where the wrapper goes, or null when a whole install is asked about
 * @param input.runsFrom the folder this process runs from
 */
export function wrapperToolRefusal({ host, hostFile, target, runsFrom }: WrapperToolRuleInput): HostConfigRefusalError | null {
  const tool = host.tool ?? join(hostPlaceOf(host).checkout, "packages/agent-org");
  const resolved = resolvedPath(tool);
  if (resolved !== null && resolved === resolvedPath(runsFrom)) return null;
  const named = host.tool === undefined ? `is not set, so the wrapper would run ${tool}` : `names ${tool}`;
  const found = resolved === null ? "which is not there" : `which resolves to ${resolved}`;
  const pointed = host.tool === undefined ? "set `tool` in it to the installed version" : "point `tool` at the installed version with `atomaut tool:check --fix`";
  const remedy = target === null ? installRemedy(resolved, pointed) : `so ${target} is not written: run the command from the tool the file names, or ${pointed}`;
  return new HostConfigRefusalError("tool", `${named}, ${found}, not the tool this process runs from (${runsFrom}), ${remedy}`, { source: hostFile });
}

/**
 * What a refused install says to do: run the named tool's own install or repair the host file, and only the repair where that folder is not there to run.
 * @param resolved the named tool's folder with links resolved, or null when it is not there
 * @param pointed what says how to repair `tool`
 */
function installRemedy(resolved: string | null, pointed: string): string {
  return `so nothing was installed: ${resolved === null ? pointed : `run \`node ${resolved}/src/bin.ts host:install\`, or ${pointed}`}`;
}

function resolvedPath(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}
