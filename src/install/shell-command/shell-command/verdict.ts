/** The `atomaut command` row: whether what the shell runs is the installed tool, and what to do when it is not. */
import { join, resolve } from "node:path";

import type { CopyComparison } from "../../tool-copy/index.types.ts";
import { currentLink } from "../../tool-copy/tool-versions.ts";
import type { CommandCheck, CopiedReading, LauncherFailureInput, ShellContext, ShellReading, ShimFailureInput } from "../shell-command.types.ts";

export const COMMAND_CHECK_NAME = "atomaut command";

/**
 * A path as a person writes it: under the home folder as `~/...`.
 * @param path the absolute path to shorten
 * @param home the person's home folder
 */
export const tilde = (path: string, home: string): string => (path === home ? "~" : (path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path));

const TYPE_FIX = "run `type atomaut` in your shell to see what it runs";

const ARTICLE: Record<"alias" | "function" | "file", string> = { alias: "an alias", function: "a shell function", file: "the file on PATH" };

const isSamePath = (a: string, b: string): boolean => resolve(a) === resolve(b);

/**
 * The row for the reading: ok when it runs the installed tool through `current` (or a newer development checkout host.json names), a warning when the shell cannot say, else failed.
 * The installed tool counts only when it is reached through `current`: an alias that names a version folder runs the right code today and the wrong code after the next update.
 * Judging is pure, so a test drives every verdict with a value.
 * @param reading what the shell runs, as `readShellCommand` read it
 * @param context the tool's location, the shim's folder, host.json's development checkout and the home folder
 */
export function judgeShellCommand(reading: ShellReading, context: ShellContext): CommandCheck {
  const { tool, binDir: binDirectory, home } = context;
  if (reading.kind === "unreadable") return { name: COMMAND_CHECK_NAME, ok: true, warning: true, detail: reading.reason, fix: TYPE_FIX };
  if (reading.kind === "absent") {
    return { name: COMMAND_CHECK_NAME, ok: true, warning: true, detail: "your login shell finds no `atomaut`", fix: `add ${tilde(binDirectory, home)} to PATH: export PATH="${tilde(binDirectory, home)}:$PATH" in your shell's rc file` };
  }
  const current = currentLink(tool);
  if (reading.noInstall) return { name: COMMAND_CHECK_NAME, ok: true, detail: `this machine has no installed tool yet (${tilde(current, home)}), so there is nothing to compare \`atomaut\` with`, fix: null };
  return copyCheckOf(reading, context) ?? failureOf(reading, context);
}

function copyCheckOf(reading: CopiedReading, context: ShellContext): CommandCheck | null {
  const { tool, home, devTool } = context;
  const current = currentLink(tool);
  const where = reading.defined === null || reading.defined.line === null ? "" : ` (${tilde(reading.defined.file, home)}:${reading.defined.line})`;
  if (reading.copyRoot !== null && isSamePath(reading.copyRoot, current)) {
    return { name: COMMAND_CHECK_NAME, ok: true, detail: `${ARTICLE[reading.kind]}${where} runs the installed tool through ${tilde(current, home)}`, fix: null };
  }
  const isDevelopment = reading.copyRoot !== null && devTool !== null && isSamePath(reading.copyRoot, devTool) && reading.comparison?.kind === "newer-or-same";
  if (isDevelopment) return { name: COMMAND_CHECK_NAME, ok: true, detail: `${ARTICLE[reading.kind]}${where} runs ${tilde(devTool, home)}, the development checkout host.json names, and it is at least as new as the installed tool`, fix: null };
  return null;
}

function failureOf(reading: CopiedReading, context: ShellContext): CommandCheck {
  const { tool, binDir: binDirectory, home } = context;
  const current = currentLink(tool);
  const runs = reading.copyRoot === null ? `something that is not a copy of the tool I could match (${reading.said})` : `${tilde(reading.copyRoot, home)}${versionsOf(reading.comparison)}`;
  const owned = context.orgHost && reading.kind === "file" && reading.launcher === join(binDirectory, "atomaut");
  if (owned) return launcherFailure({ binDir: binDirectory, home, current, runs });
  return shimFailure({ reading, context, current, runs });
}

function launcherFailure({ binDir: binDirectory, home, current, runs }: LauncherFailureInput): CommandCheck {
  return { name: COMMAND_CHECK_NAME, ok: false, detail: `\`atomaut\` in your shell is the launcher ${tilde(binDirectory, home)}/atomaut, which runs ${runs}, not the installed tool (${tilde(current, home)}).`,
    fix: `run \`node ${tilde(current, home)}/src/bin.ts host:install\`, which writes the launcher this host's \`host:install\` owns, so that it runs ${tilde(current, home)}. If it is refused because host.json's \`tool\` is another copy, run \`node ${tilde(current, home)}/src/bin.ts tool:check --fix\` first` };
}

function shimFailure({ reading, context, current, runs }: ShimFailureInput): CommandCheck {
  const { binDir: binDirectory, home, devTool } = context;
  const where = reading.defined === null ? "defined somewhere I could not find in your start-up files" : (reading.kind === "file" ? `the file is ${tilde(reading.defined.file, home)}`
    : `defined at ${tilde(reading.defined.file, home)}:${reading.defined.line}`);
  const newer = devTool === null && reading.comparison?.kind === "newer-or-same" ? " A checkout used on purpose for development is allowed when host.json names it as `devTool`." : "";
  const edit = reading.kind === "file" ? `replaces ${tilde(reading.defined?.file ?? binDirectory, home)} with the shim` : `comments out that definition`;
  return {
    name: COMMAND_CHECK_NAME, ok: false,
    detail: `\`atomaut\` in your shell is ${ARTICLE[reading.kind]}, ${where}; it runs ${runs}, not the installed tool (${tilde(current, home)}).${newer}`,
    fix: `run \`node ${tilde(current, home)}/src/bin.ts command:check --fix\`, which ${edit} (a backup of the file is kept) and installs ${tilde(binDirectory, home)}/atomaut, the shim that always runs ${tilde(current, home)}`,
  };
}

/**
 * The versions a failing copy is set against, in words.
 * @param comparison how the copy compares with the installed tool, or null when it was not compared
 */
function versionsOf(comparison: CopyComparison | null): string {
  if (comparison === null || comparison.kind === "no-install") return "";
  if (comparison.kind === "installed") return ", which `current` names today but will leave behind at the next update";
  return ` (${comparison.copy}, against the installed ${comparison.installed})`;
}
