/**
 * The hook's refusal of a change to a file the run gave up, or that another run now holds (HEY-595). The board marks them beside the outcome file before it frees them, so no two runs edit one file at once. A file tool and a
 * Bash write the text shows are refused at the call; a push is refused when the commits it sends change a marked path, which catches an edit a script made that the text cannot show.
 */
import { readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

import { followCommands, pushesOf } from "../shell-reading/git-commands.ts";
import { programAt } from "../shell-reading/shell-handoffs.ts";
import type { ShellCommand } from "../shell-reading/shell-script.types.ts";
import { writtenPaths } from "../shell-reading/unread-commands.ts";
import { RELEASED_FILE } from "../worker-files/run-file-names.ts";
import type { MarkedPath, PushedTree, ReleasedCall, ReleasedMark } from "./released-files.types.ts";
import { resolveWritePath } from "./ticket-folder-settings.ts";
import { FILE_TOOLS } from "./tool-verdicts.ts";

/**
 * Why the call changes a marked file, or null when it does not.
 * @param call the call judged
 */
export function releasedRefusal(call: ReleasedCall): string | null {
  const mark = readMark(call.ticketDirectory);
  if (mark === null || mark.paths.length === 0) return null;
  if (FILE_TOOLS.has(call.tool)) return writeRefusal(mark, [resolve(String(call.input.file_path ?? call.input.notebook_path ?? ""))]);
  return call.tool === "Bash" ? bashRefusal(mark, call) : null;
}

/** The mark in `ticketDirectory`, or null when there is none or it cannot be read. */
function readMark(ticketDirectory: string): ReleasedMark | null {
  try {
    const mark = JSON.parse(readFileSync(join(ticketDirectory, RELEASED_FILE), "utf8")) as ReleasedMark;
    return Array.isArray(mark.paths) && Array.isArray(mark.except) && typeof mark.folder === "string" ? mark : null;
  } catch {
    return null;
  }
}

function bashRefusal(mark: ReleasedMark, call: ReleasedCall): string | null {
  const command = String(call.input.command ?? "");
  return writeRefusal(mark, bashTargets(command, call.cwd)) ?? pushRefusal(mark, command, call);
}

/** The files the text of `command` shows it writes, each from the folder it runs in: `cwd`, then every folder the command changes to before it. */
function bashTargets(command: string, cwd = "."): string[] {
  const seen: ShellCommand[] = [];
  followCommands(command, { command: (each) => { seen.push(each); }, script: () => {}, gaveUp: () => {} });
  let folder = cwd;
  return seen.flatMap((each) => {
    folder = folderAfter(folder, each);
    return writtenBy(each).map((file) => resolve(folder, file));
  });
}

/** The folder the commands after this one run in, which `words` of a `cd` change from `folder`. */
function folderAfter(folder: string, { words }: ShellCommand): string {
  const at = programAt(words);
  return words[at] === "cd" ? resolve(folder, words[at + 1] ?? ".") : folder;
}

/** The files one `command` writes: what the shell readers see, without what `cp` only reads, and with what `sed -i` rewrites. */
function writtenBy(command: ShellCommand): string[] {
  const read = new Set(copiedSources(command));
  return [...writtenPaths(command).filter((file) => !read.has(file)), ...editedInPlace(command)];
}

/** The files a `cp` of these `words` copies from, unless `-t` names its target. */
function copiedSources({ words }: ShellCommand): string[] {
  const at = programAt(words);
  if (words[at] !== "cp" || words.some((word) => word.startsWith("-t") || word.startsWith("--target-directory"))) return [];
  return words.slice(at + 1).filter((word) => !word.startsWith("-")).slice(0, -1);
}

/** The files `sed -i` rewrites, of the `words` of one command: its operands after the script, which `-e` or `-f` names instead. */
function editedInPlace({ words }: ShellCommand): string[] {
  const at = programAt(words);
  if (words[at] !== "sed" || words.every((word) => !/^(?:-[a-zA-Z]*i|--in-place)/.test(word))) return [];
  const operands = words.slice(at + 1).filter((word) => !word.startsWith("-"));
  return words.some((word) => /^(?:-[a-zA-Z]*[ef]$|--expression|--file)/.test(word)) ? operands : operands.slice(1);
}

function writeRefusal(mark: ReleasedMark, files: readonly string[]): string | null {
  const refusals = files.values().map((file) => fileRefusal(mark, file));
  return refusals.find((refusal) => refusal !== null) ?? null;
}

function fileRefusal(mark: ReleasedMark, file: string): string | null {
  const name = claimedName(mark, file);
  const marked = name === null ? undefined : markedFor(mark, name);
  return name === null || marked === undefined ? null : refusalFor(name, marked);
}

/** The path of `mark` that covers `name`, unless the run still holds that file. */
function markedFor(mark: ReleasedMark, name: string): MarkedPath | undefined {
  if (mark.except.includes(name)) return undefined;
  return mark.paths.find(({ path }) => path === name || ((path.endsWith("/") || path.endsWith(":")) && name.startsWith(path)));
}

/** `file` as `<repo>:<path>` within the worktrees of `mark`, or null when it is in none. */
function claimedName(mark: ReleasedMark, file: string): string | null {
  const within = relative(resolveWritePath(mark.folder), resolveWritePath(file));
  const [repository, ...rest] = within.split(sep);
  return repository === "" || repository === ".." || rest.length === 0 ? null : `${repository}:${rest.join("/")}`;
}

function refusalFor(name: string, { key, pull }: MarkedPath): string {
  if (key === undefined) return `${name} is a file this run gave up while it waits: the board gives it back on its next pass, so try again`;
  const holder = pull === undefined ? key : `${key} #${pull}`;
  return `${name} is with ${holder}, which took it while you waited: do not edit it. To wait for it, write a working outcome whose waitingOn is [{"file":"${name}"}]`;
}

/** Why a push in `command` sends a change to a path of `mark`, or null. The command runs in `cwd`, and `git` asks git in a folder. */
function pushRefusal(mark: ReleasedMark, command: string, { cwd, git }: ReleasedCall): string | null {
  const refusals = pushesOf(command, cwd).values().map(({ directory, afterCommit }) => (directory === undefined ? null : pushedRefusal(mark, { directory, afterCommit, git })));
  return refusals.find((refusal) => refusal !== null) ?? null;
}

function pushedRefusal(mark: ReleasedMark, tree: PushedTree): string | null {
  try {
    return writeRefusal(mark, pushedFiles(mark, tree));
  } catch {
    return null;
  }
}

/** The files a push from `directory` sends and the remote does not hold, on the branches of `mark`, read with `git`; with `afterCommit`, the uncommitted ones too. Throws where git cannot read: the push then says so itself. */
function pushedFiles(mark: ReleasedMark, { directory, afterCommit, git }: PushedTree): string[] {
  const ask = (...arguments_: string[]): string => git(directory, arguments_);
  const top = ask("rev-parse", "--show-toplevel");
  const sent = ask("log", "--cc", "--name-only", "--no-renames", "--format=", "-z", "HEAD", `--branches=${mark.branch}*`, "--not", "--remotes");
  const uncommitted = afterCommit ? ask("status", "--porcelain=v1", "--no-renames", "-uall", "-z").split("\0").map((entry) => entry.slice(3)) : [];
  const files = [...sent.split("\0"), ...uncommitted].map((file) => file.trim()).filter((file) => file !== "");
  return files.map((file) => join(top.trim(), file));
}
