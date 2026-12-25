// @ts-check
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { agentOrgHome, TOOL_ROOT } from "../paths.ts";
import type { Env as Environment } from "../paths.types.ts";
import type { FileReader, PackageManifest } from "./tool-versions.types.ts";

/** How often `auto-update` runs `atomaut update`: an update applies within minutes, and one with nothing new is a tag fetch that restarts nothing. Lives here, a leaf, so the version agreement can read it without `service.ts`'s plugin and terminal graph. */
export const UPDATE_INTERVAL_SECONDS = 600;

/**
 * The tool's install directory: `<agent-org home>/tool`. It holds the bare mirror `repo.git`, `versions/` and `current`.
 * @param environment the environment the agent-org home is read from
 * @param home the user's home folder
 */
export const toolDirectory = (environment: Environment, home: string): string => join(agentOrgHome(environment, home), "tool");
export const mirrorPath = (tool: string): string => join(tool, "repo.git");
export const versionsDir = (tool: string): string => join(tool, "versions");
export const versionFolder = (tool: string, name: string): string => join(versionsDir(tool), name);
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
 * The version this process runs: {@link toolVersionAt} of `TOOL_ROOT`, which node sets to the real folder even when started through `current`. A run's hooks and brief commands name that folder, and an update that moves `current` changes nothing under a run that started before it.
 */
export const runningToolVersion = (): string | null => toolVersionAt(TOOL_ROOT);

/**
 * The version the code at `root` is: its folder's name when it is a version folder, else `v<package.json version>` (a checkout install). Null when neither can be read.
 * @param root the folder the code is at
 * @param read the reader of its `package.json`; a test replaces it
 */
export function toolVersionAt(root: string, read: FileReader = (path) => readFileSync(path, "utf8")): string | null {
  const named = versionNameOf(root);
  if (named !== null) return named;
  return packagedVersionAt(root, read);
}

function packagedVersionAt(root: string, read: FileReader): string | null {
  try {
    const { version } = JSON.parse(read(join(root, "package.json"))) as PackageManifest;
    return typeof version === "string" ? `v${version}` : null;
  } catch {
    return null;
  }
}

/**
 * The version folder's name (`v0.273.0`, or `main-1a2b3c4`) when `root` is a folder under a `versions/` directory, else null.
 * @param root the folder to name
 */
export function versionNameOf(root: string): string | null {
  return basename(dirname(root)) === "versions" ? basename(root) : null;
}

/**
 * The path a unit or the launcher runs the tool through: `<tool>/current` when `root` is a version folder (so an update moves what they run without rewriting either), else `root` itself,
 * a checkout install that has not migrated yet.
 * @param root the tool's version folder, or a checkout install
 */
export function toolEntryOf(root: string): string {
  return versionNameOf(root) === null ? root : currentLink(dirname(dirname(root)));
}
