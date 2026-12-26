import { realpathSync } from "node:fs";
import { join } from "node:path";
import { HostConfigRefusal } from "../host/host-config.ts";
import { hostPlaceOf } from "../plugins/host-place.ts";
import type { WrapperToolRuleInput } from "./wrapper-tool-rule.types.ts";

/**
 * Why the `gh` wrapper of `host` may not be written by this process, or null when the tool its wrapper would run is the one running (HEY-428).
 * The wrapper mints App tokens with that tool's programs, so a host file that names another checkout would point every `gh` of the host at it.
 * Both sides are compared with links resolved, so the `current` link and the release behind it are one tool. A folder that cannot be resolved is no tool at all.
 * @param input what the rule judges
 * @param input.host the host the wrapper is rendered from
 * @param input.hostFile the file that declares the host
 * @param input.target where the wrapper goes
 * @param input.runsFrom the folder this process runs from
 */
export function wrapperToolRefusal({ host, hostFile, target, runsFrom }: WrapperToolRuleInput): HostConfigRefusal | null {
  const tool = host.tool ?? join(hostPlaceOf(host).checkout, "packages/agent-org");
  const resolved = resolvedPath(tool);
  if (resolved !== null && resolved === resolvedPath(runsFrom)) return null;
  const named = host.tool === undefined ? `is not set, so the wrapper would run ${tool}` : `names ${tool}`;
  const found = resolved === null ? "which is not there" : `which resolves to ${resolved}`;
  const pointed = host.tool === undefined ? "set `tool` in it to the installed version" : "point `tool` at the installed version with `atomaut tool:check --fix`";
  return new HostConfigRefusal("tool", `${named}, ${found}, not the tool this process runs from (${runsFrom}), so ${target} is not written: `
    + `run the command from the tool the file names, or ${pointed}`, { source: hostFile });
}

function resolvedPath(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}
