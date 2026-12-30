/** What each tool should reach: Codex's auto-update files for both of its tools, and Claude Code's pin or the package registry's latest. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { HostPaths, SeamContext } from "../host-seams.types.ts";
import type { ProgramRunner, Tool } from "../index.types.ts";
import { versionOfRelease } from "./release-names.ts";

/** The registry's answer for the newest Claude Code release (the package the native installer's `claude` is built from). */
const CLAUDE_REGISTRY_LATEST = "https://registry.npmjs.org/@anthropic-ai/claude-code/latest";

/**
 * The number a version's part starts with, such as 1 for `1-beta`, or 0 when it starts with none.
 * @param part one part of a `major.minor.patch` version
 */
const leadingNumberOf = (part: string): number => Number(/^\d+/.exec(part)?.[0] ?? 0);

/**
 * The newer of two `major.minor.patch` strings by number.
 * @param first a `major.minor.patch` version
 * @param second the version to compare it with
 */
const newer =(first: string, second: string): string => {
  const [firstParts, secondParts] = [first, second].map((v) => v.split(".").map(leadingNumberOf));
  for (let i = 0; i < 3; i += 1) if ((firstParts[i] ?? 0) !== (secondParts[i] ?? 0)) return (firstParts[i] ?? 0) > (secondParts[i] ?? 0) ? first : second;
  return first;
};

/**
 * The targets of the three tools: Codex's newest auto-update file for both of its tools, and Claude Code's pin or the registry's latest.
 * @param context the seam paths and runners
 * @param claudePin the Claude Code version the caller pinned, when it did
 */
export function readTargets(context: SeamContext, claudePin?: string): Partial<Record<Tool, string>> {
  const latest = latestCodexTarget(context.paths);
  const claude = claudePin === undefined ? registryClaudeVersion(context.runProgram) : claudePin;
  return { "codex-cli": latest, "codex-daemon": latest, "claude-code": claude };
}

/**
 * The newest Codex target any of the two auto-update files names, or `undefined` when neither names one.
 * @param paths the host's paths
 */
function latestCodexTarget(paths: HostPaths): string | undefined {
  const files = [join(paths.daemonPackages, "auto-update-version"), join(paths.standalone, "auto-update-version")].map(readTarget).filter((v): v is string => v !== undefined);
  const [first, ...rest] = files;
  if (first === undefined) return undefined;
  let latest = first;
  for (const version of rest) latest = newer(latest, version);
  return latest;
}

/**
 * The version the registry names as Claude Code's latest, or `undefined` when the registry does not answer with one.
 * @param runProgram runs `curl` with its arguments and returns its output
 */
function registryClaudeVersion(runProgram: ProgramRunner): string | undefined {
  try {
    const reported = JSON.parse(runProgram("curl", ["-fsS", "--max-time", "20", CLAUDE_REGISTRY_LATEST], 30_000)).version;
    return typeof reported === "string" && reported !== "" ? reported : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The version a target file names, or `undefined` when the file is missing or empty.
 * @param file the auto-update target file
 */
function readTarget(file: string): string | undefined {
  try {
    return versionOfRelease(readFileSync(file, "utf8").trim()) || undefined;
  } catch {
    return undefined;
  }
}
