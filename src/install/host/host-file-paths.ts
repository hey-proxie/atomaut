/**
 * The host file's paths into a folder that moved (HEY-280): the move of 2026-12-22 left `tickets.brief`, `tickets.review`, `projects[0].settings` and `tool` naming the old home, and the board came up with no
 * reviewer. So every path in the file is rewritten, wherever it is: a whole value, a path inside a longer string, a key, and the `~/` spelling.
 *
 * THE FILE IS JUDGED BEFORE ANY FOLDER MOVES (`hostFileRefusal`): one that cannot be parsed or written, or is a link, would be left naming folders that are gone.
 *
 * Each JSON string is rewritten where it stands in the text, so the file keeps its formatting.
 */
import { accessSync, constants, lstatSync, readFileSync } from "node:fs";
import { dirname, relative } from "node:path";

import { attempt, messageOf } from "../../lib/attempt.ts";
import type { FolderPaths } from "../migration/folder-move.types.ts";
import type { Warn } from "../migration/index.types.ts";
import { replaceKeepingCopy } from "../write-atomic.ts";
import type { HostFileMove, PathRename } from "./host-file-paths.types.ts";

/** A JSON string literal as it is written in the file's text. */
const JSON_STRING = /"(?:[^"\\]|\\.)*"/g;
/** What may not stand just before a path, or it is the end of a longer one (`/mnt/home/…`). */
const NOT_INSIDE_A_PATH = String.raw`(?<![\w.~/-])`;
/** What must follow a folder's path: its end, a `/`, or a character that ends a path in a longer string. A look-alike such as `.agent-orgs` has none. */
const AT_A_BOUNDARY = String.raw`(?=$|[/\s"'\`:;,|&()<>{}\[\]\\])`;

const escaped = (literal: string): string => RegExp.escape(literal);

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
  const writable = attempt(() => { for (const path of [hostPath, dirname(hostPath)]) accessSync(path, constants.W_OK); });
  return writable.ok ? null : `${hostPath} cannot be written: ${messageOf(writable.error)}`;
}

/**
 * The JSON `text` with each path into one of `folders` named under the folder's new path. PURE.
 * @param text the host file's text
 * @param folders the folders that moved
 * @param home the person's home, which `~/` stands for
 */
export function withMovedPaths(text: string, folders: readonly FolderPaths[], home: string): string {
  const renames = renamesFor(folders, home);
  return text.replaceAll(JSON_STRING, (literal) => {
    const parsed = attempt(() => JSON.parse(literal) as string);
    if (!parsed.ok) return literal;
    const next = renamed(parsed.value, renames);
    return next === parsed.value ? literal : JSON.stringify(next);
  });
}

/**
 * The rewrites of each moved folder, as a pattern and its new text, in both spellings: the absolute path and the `~/` one. PURE.
 * @param folders the folders that moved
 * @param home the person's home, which `~/` stands for
 */
function renamesFor(folders: readonly FolderPaths[], home: string): readonly PathRename[] {
  const spellings = folders.flatMap(({ old, next }) => [{ old, next }, { old: `~/${relative(home, old)}`, next: `~/${relative(home, next)}` }]);
  return spellings.map(({ old, next }) => ({ path: new RegExp(`${NOT_INSIDE_A_PATH}${escaped(old)}${AT_A_BOUNDARY}`, "g"), next }));
}

/**
 * The `value` with every rewrite applied in turn. PURE.
 * @param value the string to rewrite
 * @param renames the rewrites, in order
 */
function renamed(value: string, renames: readonly PathRename[]): string {
  let done = value;
  for (const { path, next } of renames) done = done.replace(path, () => next);
  return done;
}
