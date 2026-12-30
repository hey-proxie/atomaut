// @ts-check
/** What `atomaut` runs in the person's shell: read here, judged in `shell-command/verdict.ts`. */
import { existsSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";

import { readOrNull } from "../paths.ts";
import type { Environment } from "../paths.types.ts";
import { compareWithInstalled } from "../tool-copy/tool-copy.ts";
import { currentLink } from "../tool-copy/tool-versions.ts";
import type { Said, ShellDependencies, ShellReading } from "./shell-command.types.ts";
import { bodyAt, findDefinition } from "./shell-command/definition-search.ts";
import { binOfCommand, binOfLauncher, readLink } from "./shell-command/launcher-target.ts";
import { parseSaid, SHELL_TIMEOUT_MS, typeInShell } from "./shell-command/login-shell.ts";

const firstOnPath = (name: string, environment: Environment): string | null => (environment.PATH ?? "").split(delimiter).filter((directory) => directory !== "").map((directory) => join(directory, name)).find((path) => existsSync(path)) ?? null;

/**
 * The machine's own seams: the shell, the files, PATH, and the comparison with the installed tool of `tool`.
 * @param environment the environment, which holds the shell and PATH
 * @param home the person's home folder
 * @param tool the tool's folder, whose installed copy the shell's command is compared with
 */
export function realShellDependencies(environment: Environment, home: string, tool: string): ShellDependencies {
  return { env: environment, home, type: (shell) => typeInShell(shell, environment), read: readOrNull, readlink: readLink, which: (name) => firstOnPath(name, environment), compare: (copyRoot) => compareWithInstalled(copyRoot, { tool }), hasInstall: () => existsSync(join(currentLink(tool), "src", "bin.ts")) };
}

/**
 * What `atomaut` runs in the person's login shell, or why that could not be read. With `SHELL` unset, the first `atomaut` on PATH.
 * This is the only impure part: it runs the shell and reads files, so the judgement takes its answer as a value.
 * @param dependencies the shell's answer, the files it reads and the PATH to search, the machine's own unless a test passes its own
 */
export function readShellCommand(dependencies: ShellDependencies): ShellReading {
  const shell = dependencies.env.SHELL ?? "";
  if (shell === "") {
    const found = dependencies.which("atomaut");
    return found === null ? { kind: "absent" } : readingOf({ kind: "file", path: found }, shell, dependencies);
  }
  const text = dependencies.type(shell);
  if (text === null) return { kind: "unreadable", reason: `${shell} could not be asked what \`atomaut\` is (it did not answer within ${SHELL_TIMEOUT_MS / 1000} seconds, or could not start)` };
  const said = parseSaid(text);
  if (said === "absent") return { kind: "absent" };
  return said === null ? { kind: "unreadable", reason: `${shell} answered \`type atomaut\` with nothing this check understands: ${text.trim().split("\n").at(-1)}` } : readingOf(said, shell, dependencies);
}

function readingOf(said: Said, shell: string, dependencies: ShellDependencies): ShellReading {
  const defined = said.kind === "file" ? { file: said.path, line: null } : findDefinition(shell, said.kind, dependencies);
  const command = said.kind === "alias" ? said.command : (said.kind === "function" ? `${said.body}\n${bodyAt(defined, dependencies)}` : said.path);
  const { bin, launcher } = said.kind === "file" ? { bin: binOfLauncher(said.path, dependencies), launcher: said.path } : binOfCommand(command, dependencies);
  const copyRoot = bin === null ? null : dirname(dirname(bin));
  const text = said.kind === "alias" ? said.command : (said.kind === "function" ? "a shell function" : said.path);
  return { kind: said.kind, said: text, launcher, copyRoot, defined, comparison: copyRoot === null ? null : dependencies.compare(copyRoot), noInstall: !dependencies.hasInstall() };
}
