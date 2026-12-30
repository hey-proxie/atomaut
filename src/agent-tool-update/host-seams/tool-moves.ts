/** How one tool is moved to a version by its installer, and how it is pointed back at the one it left. */
import { existsSync, readdirSync, renameSync, symlinkSync } from "node:fs";
import { join } from "node:path";

import type { SeamContext } from "../host-seams.types.ts";
import type { Tool } from "../index.types.ts";
import { versionOfRelease } from "./release-names.ts";

/**
 * Moves one tool to `to`, through the program that installs it.
 * @param context the seam paths and runners
 * @param tool the tool to move
 * @param to the version to install
 */
export function moveTool(context: SeamContext, tool: Tool, to: string): void {
  if (tool === "codex-cli") context.codex(["update"], 300_000);
  else if (tool === "codex-daemon") context.codex(["app-server", "daemon", "update", "--from-cli", "--yes"], 300_000);
  else context.runProgram("claude", ["install", to], 300_000);
}

/**
 * Points a tool back at `to`: its release directory where one is kept, else a fresh install of that version.
 * @param context the seam paths and runners
 * @param tool the tool to revert
 * @param to the version to point back at
 */
export function revertTool(context: SeamContext, tool: Tool, to: string): void {
  if (tool === "codex-cli") flip(join(context.paths.standalone, "current"), releaseDirectory(context.paths.standalone, to));
  else if (tool === "codex-daemon") revertCodexDaemon(context, to);
  else revertClaudeCode(context, to);
}

/**
 * Points the Codex daemon back at `to`, then restarts the daemon so it runs that release.
 * @param context the seam paths and runners
 * @param to the version to point back at
 */
function revertCodexDaemon(context: SeamContext, to: string): void {
  flip(join(context.paths.daemonPackages, "current"), releaseDirectory(context.paths.daemonPackages, to));
  context.codex(["app-server", "daemon", "restart"], 120_000);
}

/**
 * Points Claude Code back at `to` when its version directory is kept, else installs that version.
 * @param context the seam paths and runners
 * @param to the version to point back at
 */
function revertClaudeCode(context: SeamContext, to: string): void {
  const directory = join(context.paths.claudeVersions, to);
  if (existsSync(directory)) flip(context.paths.claudeLink, directory);
  else context.runProgram("claude", ["install", to], 300_000);
}

/**
 * The release directory of `version` under a package's `releases`, named by its version. Throws when there is none.
 * @param packages the package directory that holds `releases`
 * @param version the version whose release directory is wanted
 */
function releaseDirectory(packages: string, version: string): string {
  const name = readdirSync(join(packages, "releases")).find((entry) => versionOfRelease(entry) === version);
  if (name === undefined) throw new Error(`no release directory for ${version} under ${join(packages, "releases")}`);
  return join(packages, "releases", name);
}

/**
 * Point `link` at `to`, atomically: a symlink made beside it and renamed over it, so there is never an instant with no link.
 * @param link the symlink to point
 * @param to the directory it should point at
 */
function flip(link: string, to: string): void {
  const next = `${link}.agent-tool-update`;
  clearPreviousLink(next);
  symlinkSync(to, next);
  renameSync(next, link);
}

/**
 * Moves the link left beside a flip out of the way, as `.old`, when there is one.
 * @param next the link left beside the flip
 */
function clearPreviousLink(next: string): void {
  try {
    renameSync(next, `${next}.old`);
  } catch {
    // none left behind
  }
}
