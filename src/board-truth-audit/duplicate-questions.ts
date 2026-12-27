/**
 * The duplicate question of the board-truth audit: an open row that reads as a twin of another row, and an open row that a completed row supersedes.
 */

import type { BoardRow } from "./board-truth-shapes.types.ts";

/**
 * @param title the row's title, or `undefined`
 * @returns the words of the title, lower-cased
 */
export const wordsOf = (title = ""): Set<string> => new Set(String(title).toLowerCase().match(/[a-z0-9][a-z0-9-]*/g));

/**
 * Only the `a11ign/<name>` form is a repository: free prose is not read for one. A trailing `.` is the sentence's, `:` and `,` are not in a name.
 * @param title the row's title, or `undefined`
 */
const reposNamedBy = (title = ""): Set<string> => new Set(String(title).toLowerCase().matchAll(/\ba11ign\/([a-z0-9][a-z0-9._-]*)/g).map((m) => m[1].replace(/\.+$/, "")));

/**
 * Two titles that each name a repository and name different ones are two rows (the six per-repository adoption rows differ in one word of thirty). A title naming none,
 * or two naming the same set, are compared by words alone: a real twin filed twice under one epic is the case the question exists for.
 * @param row the open row
 * @param other the row it is compared with
 */
export function doesNameDifferRepos(row: BoardRow, other: BoardRow): boolean {
  const [rowRepos, otherRepos] = [reposNamedBy(row.title), reposNamedBy(other.title)];
  return rowRepos.size > 0 && otherRepos.size > 0 && (rowRepos.size !== otherRepos.size || [...rowRepos].some((name) => !otherRepos.has(name)));
}

/**
 * @param left the words of one title
 * @param right the words of the other
 * @returns words in common over all words
 */
export function similarity(left: Set<string>, right: Set<string>): number {
  const shared = [...left].filter((w) => right.has(w)).length;
  return shared / (left.size + right.size - shared);
}
