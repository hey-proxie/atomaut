/** How the three installed versions are read, from the three programs. */
import type { ProgramRunner, Tool, Versions } from "../index.types.ts";
import { causeOf } from "./cause-words.ts";
import type { CodexCaller } from "./codex-caller.types.ts";
import type { ReadVersion } from "./installed-versions.types.ts";

/**
 * The three installed versions, read from the three programs. Throws, naming the tool, when one cannot be read.
 * @param codex runs the `codex` seam with its arguments and an optional timeout
 * @param runProgram runs a program with its arguments and returns its output
 */
export function readInstalledVersions(codex: CodexCaller, runProgram: ProgramRunner): Versions {
  return {
    "codex-cli": versionReading("codex-cli", () => codexCliVersion(codex)),
    "codex-daemon": versionReading("codex-daemon", () => codexDaemonVersion(codex)),
    "claude-code": versionReading("claude-code", () => claudeCodeVersion(runProgram)),
  };
}

/**
 * The version a tool reads, or a throw that names the tool and the cause.
 * @param tool the tool being read
 * @param read reads the version
 */
function versionReading(tool: Tool, read: ReadVersion): string {
  try {
    return read();
  } catch (error) {
    throw new Error(`${tool}: ${causeOf(error)}`, { cause: error });
  }
}

/**
 * Codex's CLI version, from `codex --version`.
 * @param codex runs the `codex` seam with its arguments
 */
function codexCliVersion(codex: CodexCaller): string {
  const version = /codex-cli (\S+)/.exec(codex(["--version"]))?.[1];
  if (version === undefined) {
    throw new Error("no version in `codex --version`");
  }
  return version;
}

/**
 * Codex's daemon version, from `codex app-server daemon version`.
 * @param codex runs the `codex` seam with its arguments
 */
function codexDaemonVersion(codex: CodexCaller): string {
  const reported = JSON.parse(codex(["app-server", "daemon", "version"])).appServerVersion;
  if (typeof reported !== "string") throw new TypeError("`codex app-server daemon version` names no appServerVersion (is the daemon running?)");
  return reported;
}

/**
 * Claude Code's version, from `claude --version`.
 * @param runProgram runs a program with its arguments and returns its output
 */
function claudeCodeVersion(runProgram: ProgramRunner): string {
  const version = /^(\S+) \(Claude Code\)/.exec(runProgram("claude", ["--version"]).trim())?.[1];
  if (version === undefined) {
    throw new Error("no version in `claude --version`");
  }
  return version;
}
