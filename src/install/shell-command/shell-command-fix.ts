// @ts-check
import { existsSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { shimTextFor, writeLauncher } from "./launcher.ts";
import { tilde, type ShellReading } from "./shell-command.ts";
import { currentLink } from "../tool-copy/tool-versions.ts";

const FILE_MODE = 0o644;
/** An alias that is a statement of its own: nothing before it on the line, its value closed, at most a comment after it. */
const STANDALONE_ALIAS = /^\s*alias\s+(?:-\S+\s+)?atomaut=(?:'[^']*'|"[^"]*"|\S+)\s*(?:#.*)?$/;

export type FixDependencies = Readonly<{
  home: string;
  binDir: string;
  tool: string;
  now: () => Date;
  /** The host declares a project, so `host:install` owns the launcher in `binDir`. */
  orgHost: boolean;
  /** Whether the shell accepts the edited start-up file as a script. */
  accepts: (file: string) => boolean;
}>;

/** What the fix did: a line for each change, and why it left the rest (null when it left nothing). */
export type FixResult = Readonly<{ done: string[]; refused: string | null }>;

const refuse = (why: string): FixResult => ({ done: [], refused: why });
const stampOf = (now: Date): string => now.toISOString().replace(/[:.]/g, "-");
const insideHome = (path: string, home: string): boolean => resolve(path).startsWith(`${resolve(home)}/`);
/**
 * Text as the bytes of a start-up file carry it: each byte one character, so a file is edited and written back exactly.
 * @param text the text to convert
 */
const asBytes = (text: string): string => Buffer.from(text, "utf8").toString("latin1");
const BRACES = /[{}]/g;

/** Whether the definition on `line` closes on that same line: it has a `{` and as many `}` as `{`. */
const closesOnItsLine = (line: string): boolean => {
  const braces: string[] = line.match(BRACES) ?? [];
  return braces.includes("{") && braces.filter((brace) => brace === "{").length === braces.filter((brace) => brace === "}").length;
};

/**
 * Fixes one reading that is not the installed tool: the alias, function or PATH file it names is replaced, with a backup, and the shim is in `binDir`.
 * @param reading what the shell said `atomaut` is
 * @param deps the fix's settings
 */
export function fixShellCommand(reading: ShellReading, deps: FixDependencies): FixResult {
  if (reading.kind === "unreadable" || reading.kind === "absent") return { done: ensureShim(deps), refused: null };
  if (reading.kind === "file" && reading.launcher === null) return refuse("the file on PATH could not be named, so it is left as it is");
  const replaced = reading.kind === "file" ? replaceFile(reading.launcher as string, deps) : commentOut(reading, deps);
  return replaced.refused === null ? { done: [...replaced.done, ...ensureShim(deps)], refused: null } : replaced;
}

/**
 * The shim in `binDir`, written when there is none (and the host's `host:install` does not own it). Never replaces one that is there: a stale one is a file on PATH, and the next pass replaces it.
 * @param deps the fix's settings
 */
function ensureShim(deps: FixDependencies): string[] {
  const shim = join(deps.binDir, "atomaut");
  if (deps.orgHost || existsSync(shim)) return [];
  writeLauncher(shim, shimTextFor(deps.tool));
  return [`wrote the installed shim ${tilde(shim, deps.home)}`];
}

/**
 * Replaces the file on PATH that is not the shim with the shim, keeping the file as its backup. The launcher an org host's `host:install` owns is left to that command.
 * @param path the file on PATH
 * @param deps the fix's settings
 */
function replaceFile(path: string, deps: FixDependencies): FixResult {
  const shim = join(deps.binDir, "atomaut");
  const why = whyPathStays(path, shim, deps);
  if (why !== null) return refuse(why);
  const backup = `${path}.before-atomaut-${stampOf(deps.now())}`;
  renameSync(path, backup);
  writeLauncher(path, shimTextFor(deps.tool));
  return { done: [`replaced ${tilde(path, deps.home)} with the installed shim (the file it replaced is kept as ${tilde(backup, deps.home)})`], refused: null };
}

function whyPathStays(path: string, shim: string, deps: FixDependencies): string | null {
  if (deps.orgHost && resolve(path) === resolve(shim)) {
    return `${tilde(path, deps.home)} is the launcher \`atomaut host:install\` owns on this host; run \`node ${currentLink(deps.tool)}/src/bin.ts host:install\` to rewrite it`;
  }
  if (realInsideHome(dirname(path), deps.home) === null || !insideHome(path, deps.home)) {
    return `${path} is outside your home folder, so it is left as it is; replace it yourself with \`sudo install -m 755 ${shim} ${path}\`, or put ${tilde(deps.binDir, deps.home)} ahead of ${dirname(path)} on PATH`;
  }
  return null;
}

/**
 * The path a start-up file really lives at, when that is inside the home folder (a link into a dotfiles folder is). Null when it is not, or does not resolve.
 * @param file the start-up file, which may be a link
 * @param home the user's home folder
 */
function realInsideHome(file: string, home: string): string | null {
  try {
    const real = realpathSync(file);
    return insideHome(real, realpathSync(home)) ? real : null;
  } catch {
    return null;
  }
}

/**
 * Comments out the alias or function at `defined`. A start-up file is the person's own, so the whole file is kept beside it and no line is deleted: the definition is commented out under a marker. The shell is asked to accept the result, and a file it refuses is put back as it was.
 * @param reading the reading that names the definition
 * @param deps the fix's settings: the home folder, the clock and the shell check
 */
function commentOut(reading: Extract<ShellReading, { defined: unknown }>, deps: FixDependencies): FixResult {
  const { defined } = reading;
  if (defined === null || defined.line === null || reading.kind === "file") {
    return refuse("I could not find where `atomaut` is defined in your start-up files, so they are left as they are; remove it yourself (`type atomaut` shows what it is)");
  }
  const where = `${tilde(defined.file, deps.home)}:${defined.line}`;
  const real = realInsideHome(defined.file, deps.home);
  if (real === null) return refuse(`${where} is outside your home folder (or cannot be read), so it is left as it is; remove that definition with the privileges the file needs`);
  return commentOutLines({ file: defined.file, start: defined.line - 1, kind: reading.kind, real, where }, deps);
}

/** A definition found in a start-up file: the file as named and where it really lives, its first line's index, and the `file:line` a person is told. */
type Definition = Readonly<{ file: string; real: string; start: number; kind: "alias" | "function"; where: string }>;

function commentOutLines({ file, real, start, kind, where }: Definition, deps: FixDependencies): FixResult {
  const original = readFileSync(real);
  const lines = original.toString("latin1").split("\n");
  const span = commentedLines({ lines, start, kind });
  if (typeof span === "string") return refuse(`${where}: ${span}, so it is left as it is; remove it yourself`);
  const now = deps.now();
  const backup = `${file}.before-atomaut-${stampOf(now)}`;
  const marker = asBytes(`# atomaut (A11-285): replaced by the installed command ${tilde(join(deps.binDir, "atomaut"), deps.home)} on ${now.toISOString().slice(0, 10)}; was:`);
  const edited = [...lines.slice(0, start), marker, ...lines.slice(start, span.end + 1).map((line) => `# ${line}`), ...lines.slice(span.end + 1)].join("\n");
  return applyEdit({ real, original, edited, backup, where }, deps);
}

/** A start-up file's edit: the file at `real`, its bytes before and its text after, where the copy of it is kept, and the `file:line` a person is told. */
type Edit = Readonly<{ real: string; original: Buffer; edited: string; backup: string; where: string }>;

function applyEdit(edit: Edit, deps: FixDependencies): FixResult {
  const failure = writeFailure(edit);
  if (failure !== null) return refuse(`${edit.where} could not be edited (${failure}), so it is left as it is`);
  if (!deps.accepts(edit.real)) return putBack(edit);
  return { done: [`commented out ${edit.where} (the whole file is kept as ${tilde(edit.backup, deps.home)})`], refused: null };
}

/**
 * Writes the `edit`; when that fails, removes the backup and answers why, else null.
 * @param edit the edit to write
 */
function writeFailure(edit: Edit): string | null {
  try {
    writeWithBackup(edit);
    return null;
  } catch (cause) {
    rmSync(edit.backup, { force: true });
    return (cause as Error).message;
  }
}

function writeWithBackup({ real, original, edited, backup }: Edit): void {
  writeFileSync(backup, original, { mode: statSync(real).mode & 0o777 || FILE_MODE, flag: "wx" });
  writeFileSync(real, Buffer.from(edited, "latin1"));
}

function putBack({ real, original, backup, where }: Edit): FixResult {
  writeFileSync(real, original);
  rmSync(backup, { force: true });
  return refuse(`commenting out ${where} would leave a file your shell refuses (it is part of a larger construct), so it is left as it is; remove it yourself`);
}

/**
 * The lines `start`..`end` commented out under the marker, or null when the definition cannot be edited safely. It edits only a definition that is a statement of its own: an alias alone on its line, or a function whose body it can close.
 * @param definition the definition to comment out
 * @param definition.lines the lines of the start-up file
 * @param definition.start the index of the definition's first line
 * @param definition.kind whether it is an alias or a function
 */
function commentedLines({ lines, start, kind }: Readonly<{ lines: readonly string[]; start: number; kind: "alias" | "function" }>): { end: number } | string {
  if (kind === "alias") {
    return STANDALONE_ALIAS.test(lines[start]) ? { end: start } : "the alias shares its line with other commands, or runs past it, so commenting the line out could change more than the alias";
  }
  const end = functionEnd(lines, start);
  return end < 0 ? "the function has no closing `}` line of its own" : { end };
}

/**
 * The last line of a function that starts at `lines[start]`: that line when it closes there, else the first line that is `}` alone. -1 when the body never closes.
 * @param lines the lines of the start-up file
 * @param start the index of the function's first line
 */
function functionEnd(lines: readonly string[], start: number): number {
  if (closesOnItsLine(lines[start])) return start;
  const close = lines.slice(start + 1).findIndex((line) => line.trim() === "}");
  return close === -1 ? -1 : start + 1 + close;
}
