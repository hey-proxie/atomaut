/** The changed lines of a `git diff -U0` text. PURE. */
import { present } from "../../lib/present.ts";
import type { ChangedFile, Hunk } from "../index/fault-making.types.ts";

const FILE_START = /^diff --git .*$/m;
const HUNK_START = /^(?=@@ )/m;
const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;
const NEW_PATH = /^\+\+\+ b\/(.*?)\t?$/m;
const OLD_PATH = /^--- a\/(.*?)\t?$/m;

/**
 * The files of `diff` with the lines each adds or changes. A hunk that only removes lines adds none, and a file that is deleted or only moved has no hunk.
 * @param diff the output of `git diff -U0 -M`
 */
export function changedFilesOf(diff: string): ChangedFile[] {
  return diff.split(FILE_START).flatMap(fileOf);
}

/** The file of one `section` of a diff, none when no line of it was added or changed. */
function fileOf(section: string): ChangedFile[] {
  const [header, ...bodies] = section.split(HUNK_START);
  const path = NEW_PATH.exec(header)?.[1];
  const hunks = bodies.map(hunkOf).filter((hunk) => hunk.to >= hunk.from);
  if (path === undefined || hunks.length === 0) return [];
  return [{ path, oldPath: OLD_PATH.exec(header)?.[1] ?? null, hunks }];
}

/** The hunk of `body`, its header line first. */
function hunkOf(body: string): Hunk {
  const [header, ...lines] = body.split("\n");
  const [, start, count] = present(HUNK_HEADER.exec(header), "the line numbers of the hunk");
  const from = Number(start);
  const removed = lines.filter((line) => line.startsWith("-")).map((line) => `${line.slice(1)}\n`).join("");
  return { from, to: from + Number(count ?? 1) - 1, removed };
}

/** The hunk of a file that is new as a whole, of `text`. */
export const wholeFileHunk = (text: string): Hunk => ({ from: 1, to: text.split("\n").length, removed: "" });
