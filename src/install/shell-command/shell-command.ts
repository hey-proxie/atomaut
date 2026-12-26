// @ts-check
import { spawnSync } from "node:child_process";
import { existsSync, readlinkSync } from "node:fs";
import { basename, delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { compareWithInstalled } from "../tool-copy/tool-copy.ts";
import { currentLink, toolDirectory } from "../tool-copy/tool-versions.ts";
import { agentOrgHome, readOrNull } from "../paths.ts";
import type { Environment } from "../paths.types.ts";
import { hasTicketOnlyShape } from "../../ticket-mode/settings/ticket-only-shape.ts";
import type { BinAndLauncher, CommandCheck, CopiedReading, Definition, DefinitionSearch, LauncherFailureInput, LauncherReads, Said, ShellContext, ShellDependencies, ShellReading, ShimFailureInput } from "./shell-command.types.ts";
import type { CopyComparison } from "../tool-copy/index.types.ts";

export const COMMAND_CHECK_NAME = "atomaut command";

const SHELL_TIMEOUT_MS = 10_000;
const BIN_TS = /\/src\/bin\.ts$/;
const MAX_LINKS = 8;

const readLink = (path: string): string | null => {
  try {
    return readlinkSync(path);
  } catch {
    return null;
  }
};

const firstOnPath = (name: string, environment: Environment): string | null => (environment.PATH ?? "").split(delimiter).filter((directory) => directory !== "").map((directory) => join(directory, name)).find((path) => existsSync(path)) ?? null;

/**
 * Whether the shell accepts `file` as a script (`<shell> -n`): the check a fix makes of a start-up file it has edited. With no shell named there is nothing to ask, and a shell that cannot be run accepts nothing.
 * @param shell the shell to ask, such as `/bin/zsh`; empty means there is nothing to ask
 * @param file the start-up file the shell is asked to check
 */
export function isSyntaxOk(shell: string, file: string): boolean {
  if (shell === "") return true;
  const result = spawnSync(shell, ["-n", file], { timeout: SHELL_TIMEOUT_MS, stdio: "ignore" });
  return result.error === undefined && result.status === 0;
}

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
 * Runs the person's shell the way a terminal does, with no terminal: login and interactive start-up files are read, stdin is closed, and the answer is waited for ten seconds.
 * @param shell the shell to run, such as `/bin/zsh`
 * @param environment the environment the shell runs in
 */
function typeInShell(shell: string, environment: Environment): string | null {
  const result = spawnSync(shell, ["-lic", "type atomaut"], { encoding: "utf8", timeout: SHELL_TIMEOUT_MS, env: { ...environment, TERM: "dumb" }, stdio: ["ignore", "pipe", "ignore"] });
  return result.error !== undefined || result.stdout === "" ? null : result.stdout;
}

/**
 * A path as a person writes it: under the home folder as `~/...`.
 * @param path the absolute path to shorten
 * @param home the person's home folder
 */
export const tilde = (path: string, home: string): string => (path === home ? "~" : (path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path));


const unquote = (text: string): string => text.trim().replace(/^[`'"]/, "").replace(/['"]$/, "");

const ALIAS_LINE = /^\s*alias\s+(?:-\S+\s+)?atomaut=/;
const FUNCTION_LINE = /^\s*(?:function\s+atomaut\b|atomaut\s*\(\s*\))/;
const SOURCE_LINE = /^\s*(?:source|\.)\s+(["']?)([^"'\s;]+)\1/;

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


/**
 * The `src/bin.ts` a launcher file runs: a symlink chain of at most `linksLeft` links that ends in one, else the `exec node '<path>/src/bin.ts'` line of a script.
 * @param path the launcher file or link
 * @param dependencies what to read, the links to follow and the home folder
 */
function binOfLauncher(path: string, dependencies: LauncherReads): string | null {
  let launcher = path;
  for (let linksLeft = MAX_LINKS; linksLeft > 0; linksLeft -= 1) {
    if (BIN_TS.test(launcher)) return launcher;
    launcher = linkedFrom(launcher, dependencies);
  }
  return binOfExecLine(launcher, dependencies);
}

/**
 * The file a link at `path` points to, resolved against the link's folder; `path` itself when it is not a link.
 * @param path the launcher file or link
 * @param dependencies the link reader
 */
function linkedFrom(path: string, dependencies: LauncherReads): string {
  const target = dependencies.readlink(path);
  if (target === null) return path;
  return isAbsolute(target) ? target : resolve(dirname(path), target);
}

function binOfExecLine(script: string, dependencies: LauncherReads): string | null {
  const exec = /^\s*exec\s+(?:"[^"]*"|'[^']*'|\S+)\s+(["']?)([^"'\s]+\/src\/bin\.ts)\1/m.exec(dependencies.read(script) ?? "");
  return exec === null ? null : expandHome(exec[2], dependencies);
}

/**
 * Whether the launcher file or link at `path` is known to run a copy of the tool other than the one at `current`. False when what it runs cannot be told, a file that is not there included.
 * `reads` gives the files and `home`; links are read from the disk.
 * @param path the launcher file or link to follow
 * @param current the installed tool's `current` folder, which the launcher should run
 * @param reads the files to read and the home folder to expand `~` in
 */
export function doesRunAnotherCopy(path: string, current: string, reads: Omit<LauncherReads, "readlink">): boolean {
  const bin = binOfLauncher(path, { ...reads, readlink: readLink });
  return bin !== null && resolve(bin) !== join(current, "src", "bin.ts");
}

/**
 * `~`, `$HOME` and `$ATOMAUT_HOME` at the start of a path word, as the shell would expand them; other words are returned as they are.
 * @param word the word from the command line, possibly quoted
 * @param dependencies the home folder and the environment the words expand in
 * @param dependencies.home the person's home folder
 * @param dependencies.env the environment, which holds `ATOMAUT_HOME`
 */
export function expandHome(word: string, { home, env: environment }: Pick<ShellDependencies, "home" | "env">): string {
  const stripped = word.replaceAll(/^["']|["']$/g, "");
  if (stripped === "~" || stripped.startsWith("~/")) return home + stripped.slice(1);
  const variable = /^\$\{?(HOME|ATOMAUT_HOME)\}?(\/.*)?$/.exec(stripped);
  if (variable === null) return stripped;
  return (variable[1] === "HOME" ? home : agentOrgHome(environment, home)) + (variable[2] ?? "");
}

/**
 * The `src/bin.ts` a command line (an alias's words, a function's body) runs: a word that is one, else a word that is a launcher file.
 * @param command the command line, as the alias or function text states it
 * @param dependencies what to read and the home folder to expand `~` in
 */
function binOfCommand(command: string, dependencies: ShellDependencies): BinAndLauncher {
  const words = command.split(/\s+/).filter((word) => word !== "").map((word) => expandHome(word, dependencies));
  const direct = words.find((word) => BIN_TS.test(word));
  if (direct !== undefined) return { bin: direct, launcher: null };
  const launcher = words.find((word) => isAbsolute(word) && (dependencies.read(word) !== null || dependencies.readlink(word) !== null));
  return { bin: launcher === undefined ? null : binOfLauncher(launcher, dependencies), launcher: launcher ?? null };
}

/**
 * The definition of an alias or function that wins: the last one the shell reads. Null when no start-up file defines it.
 * @param shell the shell whose start-up files are read
 * @param kind whether the definition is an alias or a function
 * @param dependencies what to read and the home folder the start-up files are in
 */
export function findDefinition(shell: string, kind: "alias" | "function", dependencies: ShellDependencies): Definition | null {
  return startupFiles(shell, dependencies).flatMap((file) => definitionsIn({ file, kind, deps: dependencies })).at(-1) ?? null;
}

/**
 * Every definition of `atomaut` of this kind in `file` and the files it sources (one level deep), in reading order.
 * @param options the file to read and how deep the reading already is
 * @param options.file the start-up file to read
 * @param options.kind whether the definition is an alias or a function
 * @param options.deps what to read and the home folder that sourced paths expand in
 * @param options.depth how many files deep the reading already is
 */
function definitionsIn(options: DefinitionSearch): Definition[] {
  const { file, kind, deps: dependencies, depth = 0 } = options;
  const lines = (dependencies.read(file) ?? "").split("\n");
  const found: Definition[] = [];
  for (const [index, line] of lines.entries()) {
    if (!/^\s*#/.test(line)) found.push(...definitionsInLine({ file, kind, deps: dependencies, depth }, line, index));
  }
  return found;
}

/**
 * The definitions a line of a start-up file makes, and those of the file it sources when that is within the depth allowed.
 * @param options the file, the kind of definition, the seams and how deep the reading has gone
 * @param options.file the start-up file the line is in
 * @param options.kind whether the definition is an alias or a function
 * @param options.deps what to read and the home folder that sourced paths expand in
 * @param options.depth how many files deep the reading already is
 * @param line the line to read
 * @param index the line's index in its file
 */
function definitionsInLine({ file, kind, deps: dependencies, depth }: Required<DefinitionSearch>, line: string, index: number): Definition[] {
  const found: Definition[] = (kind === "alias" ? ALIAS_LINE : FUNCTION_LINE).test(line) ? [{ file, line: index + 1 }] : [];
  const sourced = SOURCE_LINE.exec(line);
  if (sourced !== null && depth < 1) found.push(...definitionsIn({ file: expandHome(sourced[2], dependencies), kind, deps: dependencies, depth: depth + 1 }));
  return found;
}

/**
 * The start-up files a login, interactive shell reads, in the order it reads them.
 * @param shell the shell whose start-up files are listed
 * @param dependencies the home folder and the environment, which holds `ZDOTDIR`
 */
function startupFiles(shell: string, dependencies: ShellDependencies): string[] {
  const isZsh = basename(shell) === "zsh";
  const directory = isZsh ? dependencies.env.ZDOTDIR ?? dependencies.home : dependencies.home;
  const names = isZsh ? [".zshenv", ".zprofile", ".zshrc", ".zlogin"] : [".bash_profile", ".bash_login", ".profile", ".bashrc"];
  return names.map((name) => `${directory}/${name}`);
}

/**
 * The body of a function whose definition is at `defined`: its line, up to the closing line, for the words it runs.
 * @param defined where the function is defined, or null when no file defines it
 * @param dependencies what to read the start-up file with
 */
function bodyAt(defined: Definition | null, dependencies: ShellDependencies): string {
  if (defined === null || defined.line === null) return "";
  const lines = (dependencies.read(defined.file) ?? "").split("\n").slice(defined.line - 1);
  const end = lines.findIndex((line, index) => (index === 0 ? /\}\s*$/.test(line) && line.includes("{") : line.trim() === "}"));
  return lines.slice(0, end === -1 ? 1 : end + 1).join("\n");
}

/**
 * The `atomaut is ...` line of `type`'s text, bash's wording and zsh's. Null when there is none (and `absent` when the shell says it found nothing).
 * @param text the output of `type atomaut` in the shell
 */
function parseSaid(text: string): Said | "absent" | null {
  const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));
  const at = lines.findLastIndex((line) => line.startsWith("atomaut is "));
  if (at === -1) return /not found/.test(text) ? "absent" : null;
  const rest = lines[at].slice("atomaut is ".length);
  const alias = /^(?:an alias for|aliased to) (.*)$/.exec(rest);
  if (alias !== null) return { kind: "alias", command: unquote(alias[1]) };
  const function_ = /^a (?:shell )?function(?: from (.+))?$/.exec(rest);
  if (function_ !== null) return { kind: "function", body: lines.slice(at + 1).join("\n"), from: function_[1] ?? null };
  const file = /^hashed \((.+)\)$/.exec(rest) ?? /^(\/.*)$/.exec(rest);
  return file === null ? null : { kind: "file", path: file[1] };
}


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
    fix: `run \`node ${tilde(current, home)}/src/bin.ts host:install\`, which writes the launcher this host's \`host:install\` owns, so that it runs ${tilde(current, home)}. If it stops at the gh wrapper because host.json's \`tool\` is another copy, run \`node ${tilde(current, home)}/src/bin.ts tool:check --fix\` first` };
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

/**
 * The context for the judgement from the host file's text (null when there is none) and the environment: `devTool` is the host file's setting (an absolute path to a checkout used for
 * development), and `binDir` is `$ATOMAUT_BIN_DIR`, else the host file's `binDir`, else `~/.local/bin`. A host file that does not parse sets neither.
 * @param environment the environment, which may hold `ATOMAUT_BIN_DIR`
 * @param home the person's home folder
 * @param hostText the host file's text, or null when there is none
 */
export function shellContext(environment: Environment, home: string, hostText: string | null): ShellContext {
  const host = hostRecordIn(hostText);
  return { tool: toolDirectory(environment, home), binDir: absolute(environment.ATOMAUT_BIN_DIR) ?? absolute(host.binDir) ?? join(home, ".local", "bin"), devTool: absolute(host.devTool), home, orgHost: doesHostInstallOwnLauncher(host) };
}

/** The absolute path `value` is, or null when it is not one. */
const absolute = (value: unknown): string | null => (typeof value === "string" && isAbsolute(value) ? value : null);

/** Whether `host:install` owns the launcher of the host file `host`: it has a `primary`, or a `tickets` block and is not ticket-only (it declares projects). A file with neither, such as none yet, is not. */
const doesHostInstallOwnLauncher = (host: Readonly<Record<string, unknown>>): boolean => Object.hasOwn(host, "primary") || (Object.hasOwn(host, "tickets") && !hasTicketOnlyShape(host));

function hostRecordIn(hostText: string | null): Record<string, unknown> {
  try {
    const parsed: unknown = hostText === null ? {} : JSON.parse(hostText);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
