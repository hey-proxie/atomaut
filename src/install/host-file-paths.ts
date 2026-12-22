/**
 * The host file's paths into a folder that moved (HEY-280): the move of 2026-12-22 left `tickets.brief`, `tickets.review`, `projects[0].settings` and `tool` naming the old home, and the board came up with no
 * reviewer. So every path in the file is rewritten, wherever it is: a whole value, a path inside a longer string, a key, and the `~/` spelling.
 *
 * THE FILE IS JUDGED BEFORE ANY FOLDER MOVES (`hostFileRefusal`): one that cannot be parsed or written, or is a link, would be left naming folders that are gone.
 *
 * Each JSON string is rewritten where it stands in the text, so the file keeps its formatting.
 */
import { accessSync, constants, copyFileSync, lstatSync, readFileSync, statSync } from "node:fs";
import { dirname, relative } from "node:path";
import { attempt, messageOf } from "../lib/attempt.ts";
import type { FolderPaths, Warn } from "./folder-move.ts";
import { writeAtomic } from "./write-atomic.ts";

/** A JSON string literal as it is written in the file's text. */
const JSON_STRING = /"(?:[^"\\]|\\.)*"/g;
/** What may not stand just before a path, or it is the end of a longer one (`/mnt/home/…`). */
const NOT_INSIDE_A_PATH = String.raw`(?<![\w.~/-])`;
/** What must follow a folder's path: its end, a `/`, or a character that ends a path in a longer string. A look-alike such as `.agent-orgs` has none. */
const AT_A_BOUNDARY = String.raw`(?=$|[/\s"'\`:;,|&()<>{}\[\]\\])`;

const escaped = (literal: string): string => literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** What the host file's paths are rewritten from: where it is, the folders that moved, and the person's home, which `~/` stands for. */
type HostFileMove = Readonly<{ hostPath: string; folders: readonly FolderPaths[]; home: string }>;

/**
 * Rewrite every path of the host file that is in one of the moved `folders`, keeping the file's mode and its old text beside it. It runs on every update, so a host that moved earlier is put right.
 * @param move the host file, the folders that moved and the person's home
 * @param warn where a file that names an old path and was not rewritten is said
 * @returns one line when the file was rewritten; none otherwise
 */
export function rewriteHostFilePaths(move: HostFileMove, warn: Warn): string[] {
  const rewritten = attempt(() => rewriteIfStale(move));
  if (rewritten.ok) return rewritten.value;
  warn(`atomaut update: the old paths in the host file were not rewritten: ${messageOf(rewritten.error)}`);
  return [];
}

/** The line for a `move` that rewrote the host file, or none when the file names no old path. THROWS when it names one and cannot be rewritten. */
function rewriteIfStale(move: HostFileMove): string[] {
  const { hostPath, folders, home } = move;
  if (lstatSync(hostPath, { throwIfNoEntry: false }) === undefined) return [];
  const text = readFileSync(hostPath, "utf8");
  const next = withMovedPaths(text, folders, home);
  if (next === text) return [];
  const refusal = hostFileRefusal(hostPath);
  if (refusal !== null) throw new Error(refusal);
  return [`rewrote the old paths in ${hostPath} (the old copy is ${replaceKeepingCopy(hostPath, next)})`];
}

/** Write `next` to the file at `path` in its own mode, and keep what it was beside it. @returns the copy's path */
function replaceKeepingCopy(path: string, next: string): string {
  const copy = `${path}.bak-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  copyFileSync(path, copy);
  writeAtomic(path, next, statSync(path).mode & 0o777);
  return copy;
}

/**
 * Why the host file could not be rewritten, or null when it can be, or is not there.
 * @param hostPath the host file
 */
export function hostFileRefusal(hostPath: string): string | null {
  const stat = lstatSync(hostPath, { throwIfNoEntry: false });
  if (stat === undefined) return null;
  if (stat.isSymbolicLink()) return `${hostPath} is a symbolic link`;
  const readable = attempt(() => { JSON.parse(readFileSync(hostPath, "utf8")); });
  if (!readable.ok) return `${hostPath} cannot be read as JSON: ${messageOf(readable.error)}`;
  const writable = attempt(() => { [hostPath, dirname(hostPath)].forEach((path) => accessSync(path, constants.W_OK)); });
  return writable.ok ? null : `${hostPath} cannot be written: ${messageOf(writable.error)}`;
}

/**
 * The JSON `text` with each path into one of `folders` named under the folder's new path. PURE.
 * @param text the host file's text
 * @param folders the folders that moved
 * @param home the person's home, which `~/` stands for
 */
export function withMovedPaths(text: string, folders: readonly FolderPaths[], home: string): string {
  const spellings = folders.flatMap(({ old, next }) => [{ old, next }, { old: `~/${relative(home, old)}`, next: `~/${relative(home, next)}` }]);
  const renames = spellings.map(({ old, next }) => ({ path: new RegExp(`${NOT_INSIDE_A_PATH}${escaped(old)}${AT_A_BOUNDARY}`, "g"), next }));
  const renamed = (value: string): string => renames.reduce((done, { path, next }) => done.replace(path, () => next), value);
  return text.replace(JSON_STRING, (literal) => {
    const parsed = attempt(() => JSON.parse(literal) as string);
    if (!parsed.ok) return literal;
    const next = renamed(parsed.value);
    return next === parsed.value ? literal : JSON.stringify(next);
  });
}
