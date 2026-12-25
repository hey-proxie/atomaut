// @ts-check
import { spawnSync } from "node:child_process";
import { existsSync, readlinkSync } from "node:fs";
import { basename, delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { compareWithInstalled, type CopyComparison } from "../tool-copy/tool-copy.ts";
import { currentLink, toolDir } from "../tool-copy/tool-versions.ts";
import { agentOrgHome, readOrNull } from "../paths.ts";
import type { Env } from "../paths.types.ts";
import { hasTicketOnlyShape } from "../../ticket-mode/settings/ticket-only-shape.ts";

export const COMMAND_CHECK_NAME = "atomaut command";

/** The row: doctor's `Check`, restated here so this module (which `bin.ts` loads) does not import doctor's whole closure. */
export type CommandCheck = Readonly<{ name: string; ok: boolean; detail: string; fix: string | null; warning?: true }>;
const SHELL_TIMEOUT_MS = 10_000;
const BIN_TS = /\/src\/bin\.ts$/;
const MAX_LINKS = 8;

/** Where a definition is: a start-up file and the 1-based line, or (for a file on PATH) the file alone. */
export type Definition = Readonly<{ file: string; line: number | null }>;

/** What the shell runs for `atomaut`. `launcher` is the file on PATH (or the one an alias names); `copyRoot` the root of the tool it ends in, when that could be told. */
export type ShellReading =
  | Readonly<{ kind: "unreadable"; reason: string }>
  | Readonly<{ kind: "absent" }>
  | Readonly<{ kind: "alias" | "function" | "file"; said: string; launcher: string | null; copyRoot: string | null; defined: Definition | null; comparison: CopyComparison | null;
    /** This machine has no installed tool (no `current`), so there is nothing to compare the command with. */
    noInstall: boolean }>;

export type ShellDependencies = Readonly<{
  env: Env;
  home: string;
  /** Runs `<shell> -lic 'type atomaut'`: its text, or null when the shell could not be run or timed out. */
  type: (shell: string) => string | null;
  read: (path: string) => string | null;
  /** A symlink's target, or null when `path` is not one. */
  readlink: (path: string) => string | null;
  which: (name: string) => string | null;
  compare: (copyRoot: string) => CopyComparison;
  /** Whether `<tool>/current` names a tool that can run. */
  hasInstall: () => boolean;
}>;

const readLink = (path: string): string | null => {
  try {
    return readlinkSync(path);
  } catch {
    return null;
  }
};

const firstOnPath = (name: string, env: Env): string | null => (env.PATH ?? "").split(delimiter).filter((dir) => dir !== "").map((dir) => join(dir, name)).find((path) => existsSync(path)) ?? null;

/**
 * Whether the shell accepts `file` as a script (`<shell> -n`): the check a fix makes of a start-up file it has edited. With no shell named there is nothing to ask, and a shell that cannot be run accepts nothing.
 * @param shell the shell to ask, such as `/bin/zsh`; empty means there is nothing to ask
 * @param file the start-up file the shell is asked to check
 */
export function syntaxOk(shell: string, file: string): boolean {
  if (shell === "") return true;
  const result = spawnSync(shell, ["-n", file], { timeout: SHELL_TIMEOUT_MS, stdio: "ignore" });
  return result.error === undefined && result.status === 0;
}

/**
 * The machine's own seams: the shell, the files, PATH, and the comparison with the installed tool of `tool`.
 * @param env the environment, which holds the shell and PATH
 * @param home the person's home folder
 * @param tool the tool's folder, whose installed copy the shell's command is compared with
 */
export function realShellDeps(env: Env, home: string, tool: string): ShellDependencies {
  return { env, home, type: (shell) => typeInShell(shell, env), read: readOrNull, readlink: readLink, which: (name) => firstOnPath(name, env), compare: (copyRoot) => compareWithInstalled(copyRoot, { tool }), hasInstall: () => existsSync(join(currentLink(tool), "src", "bin.ts")) };
}

/**
 * Runs the person's shell the way a terminal does, with no terminal: login and interactive start-up files are read, stdin is closed, and the answer is waited for ten seconds.
 * @param shell the shell to run, such as `/bin/zsh`
 * @param env the environment the shell runs in
 */
function typeInShell(shell: string, env: Env): string | null {
  const result = spawnSync(shell, ["-lic", "type atomaut"], { encoding: "utf8", timeout: SHELL_TIMEOUT_MS, env: { ...env, TERM: "dumb" }, stdio: ["ignore", "pipe", "ignore"] });
  return result.error !== undefined || result.stdout === "" ? null : result.stdout;
}

/**
 * A path as a person writes it: under the home folder as `~/...`.
 * @param path the absolute path to shorten
 * @param home the person's home folder
 */
export const tilde = (path: string, home: string): string => (path === home ? "~" : path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path);

type Said = Readonly<{ kind: "alias"; command: string } | { kind: "function"; body: string; from: string | null } | { kind: "file"; path: string }>;

const unquote = (text: string): string => text.trim().replace(/^[`'"]/, "").replace(/['"]$/, "");

const ALIAS_LINE = /^\s*alias\s+(?:-\S+\s+)?atomaut=/;
const FUNCTION_LINE = /^\s*(?:function\s+atomaut\b|atomaut\s*\(\s*\))/;
const SOURCE_LINE = /^\s*(?:source|\.)\s+(["']?)([^"'\s;]+)\1/;

/**
 * What `atomaut` runs in the person's login shell, or why that could not be read. With `SHELL` unset, the first `atomaut` on PATH.
 * This is the only impure part: it runs the shell and reads files, so the judgement takes its answer as a value.
 * @param deps the shell's answer, the files it reads and the PATH to search, the machine's own unless a test passes its own
 */
export function readShellCommand(deps: ShellDependencies): ShellReading {
  const shell = deps.env.SHELL ?? "";
  if (shell === "") {
    const found = deps.which("atomaut");
    return found === null ? { kind: "absent" } : readingOf({ kind: "file", path: found }, shell, deps);
  }
  const text = deps.type(shell);
  if (text === null) return { kind: "unreadable", reason: `${shell} could not be asked what \`atomaut\` is (it did not answer within ${SHELL_TIMEOUT_MS / 1000} seconds, or could not start)` };
  const said = parseSaid(text);
  if (said === "absent") return { kind: "absent" };
  return said === null ? { kind: "unreadable", reason: `${shell} answered \`type atomaut\` with nothing this check understands: ${text.trim().split("\n").at(-1)}` } : readingOf(said, shell, deps);
}

function readingOf(said: Said, shell: string, deps: ShellDependencies): ShellReading {
  const defined = said.kind === "file" ? { file: said.path, line: null } : findDefinition(shell, said.kind, deps);
  const command = said.kind === "alias" ? said.command : said.kind === "function" ? `${said.body}\n${bodyAt(defined, deps)}` : said.path;
  const { bin, launcher } = said.kind === "file" ? { bin: binOfLauncher(said.path, deps), launcher: said.path } : binOfCommand(command, deps);
  const copyRoot = bin === null ? null : dirname(dirname(bin));
  const text = said.kind === "alias" ? said.command : said.kind === "function" ? "a shell function" : said.path;
  return { kind: said.kind, said: text, launcher, copyRoot, defined, comparison: copyRoot === null ? null : deps.compare(copyRoot), noInstall: !deps.hasInstall() };
}

/** What following a launcher needs: the files and links it reads, and what `~` and `$HOME` in it stand for. */
type LauncherReads = Pick<ShellDependencies, "read" | "readlink" | "home" | "env">;

/**
 * The `src/bin.ts` a launcher file runs: a symlink chain of at most `linksLeft` links that ends in one, else the `exec node '<path>/src/bin.ts'` line of a script.
 * @param path the launcher file or link
 * @param deps what to read, the links to follow and the home folder
 * @param linksLeft how many more links may be followed before the script's exec line is read
 */
function binOfLauncher(path: string, deps: LauncherReads, linksLeft = MAX_LINKS): string | null {
  if (linksLeft === 0) return binOfExecLine(path, deps);
  if (BIN_TS.test(path)) return path;
  const target = deps.readlink(path);
  if (target === null) return binOfExecLine(path, deps);
  return binOfLauncher(isAbsolute(target) ? target : resolve(dirname(path), target), deps, linksLeft - 1);
}

function binOfExecLine(script: string, deps: LauncherReads): string | null {
  const exec = /^\s*exec\s+(?:"[^"]*"|'[^']*'|\S+)\s+(["']?)([^"'\s]+\/src\/bin\.ts)\1/m.exec(deps.read(script) ?? "");
  return exec === null ? null : expandHome(exec[2], deps);
}

/**
 * Whether the launcher file or link at `path` is known to run a copy of the tool other than the one at `current`. False when what it runs cannot be told, a file that is not there included.
 * `reads` gives the files and `home`; links are read from the disk.
 * @param path the launcher file or link to follow
 * @param current the installed tool's `current` folder, which the launcher should run
 * @param reads the files to read and the home folder to expand `~` in
 */
export function runsAnotherCopy(path: string, current: string, reads: Omit<LauncherReads, "readlink">): boolean {
  const bin = binOfLauncher(path, { ...reads, readlink: readLink });
  return bin !== null && resolve(bin) !== join(current, "src", "bin.ts");
}

/**
 * `~`, `$HOME` and `$ATOMAUT_HOME` at the start of a path word, as the shell would expand them; other words are returned as they are.
 * @param word the word from the command line, possibly quoted
 * @param deps the home folder and the environment the words expand in
 * @param deps.home the person's home folder
 * @param deps.env the environment, which holds `ATOMAUT_HOME`
 */
export function expandHome(word: string, { home, env }: Pick<ShellDependencies, "home" | "env">): string {
  const stripped = word.replace(/^["']|["']$/g, "");
  if (stripped === "~" || stripped.startsWith("~/")) return home + stripped.slice(1);
  const variable = /^\$\{?(HOME|ATOMAUT_HOME)\}?(\/.*)?$/.exec(stripped);
  if (variable === null) return stripped;
  return (variable[1] === "HOME" ? home : agentOrgHome(env, home)) + (variable[2] ?? "");
}

/**
 * The `src/bin.ts` a command line (an alias's words, a function's body) runs: a word that is one, else a word that is a launcher file.
 * @param command the command line, as the alias or function text states it
 * @param deps what to read and the home folder to expand `~` in
 */
function binOfCommand(command: string, deps: ShellDependencies): { bin: string | null; launcher: string | null } {
  const words = command.split(/\s+/).filter((word) => word !== "").map((word) => expandHome(word, deps));
  const direct = words.find((word) => BIN_TS.test(word));
  if (direct !== undefined) return { bin: direct, launcher: null };
  const launcher = words.find((word) => isAbsolute(word) && (deps.read(word) !== null || deps.readlink(word) !== null));
  return { bin: launcher === undefined ? null : binOfLauncher(launcher, deps), launcher: launcher ?? null };
}

/**
 * The definition of an alias or function that wins: the last one the shell reads. Null when no start-up file defines it.
 * @param shell the shell whose start-up files are read
 * @param kind whether the definition is an alias or a function
 * @param deps what to read and the home folder the start-up files are in
 */
export function findDefinition(shell: string, kind: "alias" | "function", deps: ShellDependencies): Definition | null {
  return startupFiles(shell, deps).flatMap((file) => definitionsIn({ file, kind, deps })).at(-1) ?? null;
}

/**
 * Every definition of `atomaut` of this kind in `file` and the files it sources (one level deep), in reading order.
 * @param options the file to read and how deep the reading already is
 * @param options.file the start-up file to read
 * @param options.kind whether the definition is an alias or a function
 * @param options.deps what to read and the home folder that sourced paths expand in
 * @param options.depth how many files deep the reading already is
 */
function definitionsIn(options: { file: string; kind: "alias" | "function"; deps: ShellDependencies; depth?: number }): Definition[] {
  const { file, kind, deps, depth = 0 } = options;
  const lines = (deps.read(file) ?? "").split("\n");
  const found: Definition[] = [];
  lines.forEach((line, index) => {
    if (/^\s*#/.test(line)) return;
    if ((kind === "alias" ? ALIAS_LINE : FUNCTION_LINE).test(line)) found.push({ file, line: index + 1 });
    const sourced = SOURCE_LINE.exec(line);
    if (sourced !== null && depth < 1) found.push(...definitionsIn({ file: expandHome(sourced[2], deps), kind, deps, depth: depth + 1 }));
  });
  return found;
}

/**
 * The start-up files a login, interactive shell reads, in the order it reads them.
 * @param shell the shell whose start-up files are listed
 * @param deps the home folder and the environment, which holds `ZDOTDIR`
 */
function startupFiles(shell: string, deps: ShellDependencies): string[] {
  const zsh = basename(shell) === "zsh";
  const directory = zsh ? deps.env.ZDOTDIR ?? deps.home : deps.home;
  const names = zsh ? [".zshenv", ".zprofile", ".zshrc", ".zlogin"] : [".bash_profile", ".bash_login", ".profile", ".bashrc"];
  return names.map((name) => `${directory}/${name}`);
}

/**
 * The body of a function whose definition is at `defined`: its line, up to the closing line, for the words it runs.
 * @param defined where the function is defined, or null when no file defines it
 * @param deps what to read the start-up file with
 */
function bodyAt(defined: Definition | null, deps: ShellDependencies): string {
  if (defined === null || defined.line === null) return "";
  const lines = (deps.read(defined.file) ?? "").split("\n").slice(defined.line - 1);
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
  const fn = /^a (?:shell )?function(?: from (.+))?$/.exec(rest);
  if (fn !== null) return { kind: "function", body: lines.slice(at + 1).join("\n"), from: fn[1] ?? null };
  const file = /^hashed \((.+)\)$/.exec(rest) ?? /^(\/.*)$/.exec(rest);
  return file === null ? null : { kind: "file", path: file[1] };
}

/** What the judgement needs besides the reading. `devTool` is host.json's setting; `binDir` is where the shim lives. */
export type ShellContext = Readonly<{ tool: string; binDir: string; devTool: string | null; home: string;
  /** The host file declares a project: `atomaut host:install` owns the launcher in `binDir`, and onboard and `command:check` leave it to it. */
  orgHost: boolean }>;

const TYPE_FIX = "run `type atomaut` in your shell to see what it runs";

const ARTICLE: Record<"alias" | "function" | "file", string> = { alias: "an alias", function: "a shell function", file: "the file on PATH" };

const samePath = (a: string, b: string): boolean => resolve(a) === resolve(b);

/**
 * The row for the reading: ok when it runs the installed tool through `current` (or a newer development checkout host.json names), a warning when the shell cannot say, else failed.
 * The installed tool counts only when it is reached through `current`: an alias that names a version folder runs the right code today and the wrong code after the next update.
 * Judging is pure, so a test drives every verdict with a value.
 * @param reading what the shell runs, as `readShellCommand` read it
 * @param context the tool's location, the shim's folder, host.json's development checkout and the home folder
 */
export function judgeShellCommand(reading: ShellReading, context: ShellContext): CommandCheck {
  const { tool, binDir, home } = context;
  const current = currentLink(tool);
  if (reading.kind === "unreadable") return { name: COMMAND_CHECK_NAME, ok: true, warning: true, detail: reading.reason, fix: TYPE_FIX };
  if (reading.kind === "absent") {
    return { name: COMMAND_CHECK_NAME, ok: true, warning: true, detail: "your login shell finds no `atomaut`", fix: `add ${tilde(binDir, home)} to PATH: export PATH="${tilde(binDir, home)}:$PATH" in your shell's rc file` };
  }
  if (reading.noInstall) return { name: COMMAND_CHECK_NAME, ok: true, detail: `this machine has no installed tool yet (${tilde(current, home)}), so there is nothing to compare \`atomaut\` with`, fix: null };
  return copyCheckOf(reading, context) ?? failureOf(reading, context);
}

function copyCheckOf(reading: Extract<ShellReading, { copyRoot: string | null }>, context: ShellContext): CommandCheck | null {
  const { tool, home, devTool } = context;
  const current = currentLink(tool);
  const where = reading.defined === null || reading.defined.line === null ? "" : ` (${tilde(reading.defined.file, home)}:${reading.defined.line})`;
  if (reading.copyRoot !== null && samePath(reading.copyRoot, current)) {
    return { name: COMMAND_CHECK_NAME, ok: true, detail: `${ARTICLE[reading.kind]}${where} runs the installed tool through ${tilde(current, home)}`, fix: null };
  }
  const development = reading.copyRoot !== null && devTool !== null && samePath(reading.copyRoot, devTool) && reading.comparison?.kind === "newer-or-same";
  if (development) return { name: COMMAND_CHECK_NAME, ok: true, detail: `${ARTICLE[reading.kind]}${where} runs ${tilde(devTool, home)}, the development checkout host.json names, and it is at least as new as the installed tool`, fix: null };
  return null;
}

function failureOf(reading: Extract<ShellReading, { copyRoot: string | null }>, context: ShellContext): CommandCheck {
  const { tool, binDir, home } = context;
  const current = currentLink(tool);
  const runs = reading.copyRoot === null ? `something that is not a copy of the tool I could match (${reading.said})` : `${tilde(reading.copyRoot, home)}${versionsOf(reading.comparison)}`;
  const owned = context.orgHost && reading.kind === "file" && reading.launcher === join(binDir, "atomaut");
  if (owned) return launcherFailure({ binDir, home, current, runs });
  return shimFailure({ reading, context, current, runs });
}

function launcherFailure({ binDir, home, current, runs }: { binDir: string; home: string; current: string; runs: string }): CommandCheck {
  return { name: COMMAND_CHECK_NAME, ok: false, detail: `\`atomaut\` in your shell is the launcher ${tilde(binDir, home)}/atomaut, which runs ${runs}, not the installed tool (${tilde(current, home)}).`,
    fix: `run \`node ${tilde(current, home)}/src/bin.ts host:install\`, which writes the launcher this host's \`host:install\` owns, so that it runs ${tilde(current, home)}` };
}

function shimFailure({ reading, context, current, runs }: { reading: Extract<ShellReading, { copyRoot: string | null }>; context: ShellContext; current: string; runs: string }): CommandCheck {
  const { binDir, home, devTool } = context;
  const where = reading.defined === null ? "defined somewhere I could not find in your start-up files" : reading.kind === "file" ? `the file is ${tilde(reading.defined.file, home)}`
    : `defined at ${tilde(reading.defined.file, home)}:${reading.defined.line}`;
  const newer = reading.comparison?.kind === "newer-or-same" && devTool === null ? " A checkout used on purpose for development is allowed when host.json names it as `devTool`." : "";
  const edit = reading.kind === "file" ? `replaces ${tilde(reading.defined?.file ?? binDir, home)} with the shim` : `comments out that definition`;
  return {
    name: COMMAND_CHECK_NAME, ok: false,
    detail: `\`atomaut\` in your shell is ${ARTICLE[reading.kind]}, ${where}; it runs ${runs}, not the installed tool (${tilde(current, home)}).${newer}`,
    fix: `run \`node ${tilde(current, home)}/src/bin.ts command:check --fix\`, which ${edit} (a backup of the file is kept) and installs ${tilde(binDir, home)}/atomaut, the shim that always runs ${tilde(current, home)}`,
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
 * @param env the environment, which may hold `ATOMAUT_BIN_DIR`
 * @param home the person's home folder
 * @param hostText the host file's text, or null when there is none
 */
export function shellContext(env: Env, home: string, hostText: string | null): ShellContext {
  const host = hostRecordIn(hostText);
  const absolute = (value: unknown): string | null => (typeof value === "string" && isAbsolute(value) ? value : null);
  return { tool: toolDir(env, home), binDir: absolute(env.ATOMAUT_BIN_DIR) ?? absolute(host.binDir) ?? join(home, ".local", "bin"), devTool: absolute(host.devTool), home, orgHost: hostInstallOwnsLauncher(host) };
}

/** Whether `host:install` owns the launcher of the host file `host`: it has a `primary`, or a `tickets` block and is not ticket-only (it declares projects). A file with neither, such as none yet, is not. */
const hostInstallOwnsLauncher = (host: Readonly<Record<string, unknown>>): boolean => Object.hasOwn(host, "primary") || (Object.hasOwn(host, "tickets") && !hasTicketOnlyShape(host));

function hostRecordIn(hostText: string | null): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(hostText ?? "{}");
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
