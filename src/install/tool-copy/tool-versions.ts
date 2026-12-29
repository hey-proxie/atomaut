// @ts-check
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

import { toolVersionAt, versionNameOf } from "../../lib/versions/version-folder-name.ts";
import { agentOrgHome, TOOL_ROOT } from "../paths.ts";
import type { Environment } from "../paths.types.ts";

export { toolVersionAt, versionNameOf } from "../../lib/versions/version-folder-name.ts";

/** How often `auto-update` runs `atomaut update`: an update applies within minutes, and one with nothing new is a tag fetch that restarts nothing. Lives here, a leaf, so the version agreement can read it without `service.ts`'s plugin and terminal graph. */
export const UPDATE_INTERVAL_SECONDS = 600;

/**
 * The tool's install directory: `<agent-org home>/tool`. It holds the bare mirror `repo.git`, `versions/` and `current`.
 * @param environment the environment the agent-org home is read from
 * @param home the user's home folder
 */
export const toolDirectory = (environment: Environment, home: string): string => join(agentOrgHome(environment, home), "tool");
export const mirrorPath = (tool: string): string => join(tool, "repo.git");
export const versionsDirectory = (tool: string): string => join(tool, "versions");
export const versionFolder = (tool: string, name: string): string => join(versionsDirectory(tool), name);
/**
 * The symlink to the newest version folder, which every unit and the launcher run through.
 * @param tool the install directory
 */
export const currentLink = (tool: string): string => join(tool, "current");

/**
 * The installed tool's `current` link when `tool` (the install directory) has one that holds a runnable `src/bin.ts`, else null: the release every unit and the launcher run, and the one an update
 * installs the host's units and files from. A machine that has it runs no checkout, so host.json's `tool` is no longer what runs.
 * @param tool the install directory
 */
export function installedToolLink(tool: string): string | null {
  const current = currentLink(tool);
  return existsSync(join(current, "src", "bin.ts")) ? current : null;
}

/**
 * The version this process runs: {@link toolVersionAt} of `TOOL_ROOT`, which node sets to the real folder even when started through `current`. A run's hooks name that folder, and an update that moves `current` changes none of them under a run that started before it. A brief's commands go through `current`.
 */
export const runningToolVersion = (): string | null => toolVersionAt(TOOL_ROOT);

/**
 * The `src/bin.ts` to name to something that runs it after this process's version folder may be gone: a run's brief, or a hook of a session that nothing holds a folder for.
 * @param root the tool's version folder, or a checkout install
 */
export const toolBinOf = (root: string): string => join(toolEntryOf(root), "src", "bin.ts");

/**
 * The path a unit or the launcher runs the tool through: `<tool>/current` when `root` is a version folder (so an update moves what they run without rewriting either), else `root` itself,
 * a checkout install that has not migrated yet.
 * @param root the tool's version folder, or a checkout install
 */
export function toolEntryOf(root: string): string {
  return versionNameOf(root) === null ? root : currentLink(dirname(dirname(root)));
}
