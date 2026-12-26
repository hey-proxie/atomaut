/**
 * Finds a reviewer's verdict file in its checkout, by what the file says of itself: the newest file for a pull request at a head, and the verdict word a file opens with.
 */
import { closeSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { boardOf } from "./port-context.ts";
import { jsonVerdictIn, markdownOfJsonVerdict } from "./verdict-json.ts";
import type { Context } from "./port-context.types.ts";
import type { VerdictFile, WantedVerdict } from "./verdict-files.types.ts";
import type { JsonVerdict } from "./verdict-json.types.ts";

/**
 * THE VERDICT FILE A REVIEWER WROTE FOR `head` (A11-83). The role file asks the reviewer to write its verdict to a file and post it through the door, and names no path, so the file is found by
 * what it says: the newest file, at the checkout's top or one folder down, whose first line is the verdict line for pull request `number` at `head` (`headMatches`, a prefix either way). Null
 * when there is none. `tree` is the checkout searched, and `wanted` names the pull request, the head and the board's verdict reader.
 * @param tree the checkout searched
 * @param wanted the pull request and head the file must be for, and the board's verdict reader
 */
export function verdictFileIn(tree: string, wanted: WantedVerdict): string | null {
  let found: VerdictFile | null = null;
  for (const path of [...filesIn(tree), ...foldersIn(tree).flatMap(filesIn)]) found = newerOf(found, verdictFileOf(path, wanted));
  return found?.path ?? null;
}

/** The verdicts the door posts (`pr-review-verdict.sh`), each the word the parser reads. */
const DOOR_WORDS = ["convinced", "not-convinced", "needs-decision"] as const;
type DoorWord = (typeof DOOR_WORDS)[number];

/** `verdict` as the door's word, or null when the door posts no such verdict. */
const doorWordOf = (verdict: string): DoorWord | null => DOOR_WORDS.find((word) => word === verdict) ?? null;

/** The verdict file at `path` for what is `wanted` (a pull request at a head), or null when it is not one, or has been removed since it was listed (not a file to post). A verdict written as JSON answers with the Markdown file of its body (HEY-443). */
function verdictFileOf(path: string, wanted: WantedVerdict): VerdictFile | null {
  const json = jsonVerdictIn(path);
  if (json === null) {
    const line = firstLineOfFile(path);
    return line !== null && isVerdictLine(line, wanted) ? datedFile(path) : null;
  }
  if (!isWantedJson(json, wanted)) return null;
  const markdown = markdownOfJsonVerdict(path, json.body);
  return markdown === null ? null : datedFile(markdown);
}

/** Whether `line` opens a verdict the door posts, for pull request `number` at `head`, as `verdict` reads it. */
function isVerdictLine(line: string, { number, head, verdict }: WantedVerdict): boolean {
  if (!opensVerdictFor(line, number)) return false;
  const read = verdict.reviewVerdict(line);
  return doorWordOf(read.verdict) !== null && verdict.headMatches(read.head, head);
}

/** Whether a JSON verdict (its `head`, the word it `said` and its `body`) is for what is `wanted`, and that word is what its body's first line says: a review cannot be taken back, so one that contradicts itself is no verdict. */
function isWantedJson({ head, verdict: said, body }: JsonVerdict, wanted: WantedVerdict): boolean {
  const line = firstLineOf(body);
  if (!wanted.verdict.headMatches(head, wanted.head) || !isVerdictLine(line, wanted)) return false;
  return said.trim().toLowerCase().replaceAll(/[\s-]+/g, "-").replace("needs-a-decision", "needs-decision") === wanted.verdict.reviewVerdict(line).verdict;
}

const firstLineOf = (text: string): string => text.split("\n", 1)[0];

/** The verdict file at `path` with its modified time, or null when it cannot be read. */
function datedFile(path: string): VerdictFile | null {
  const at = modifiedAt(path);
  return at === null ? null : { path, at };
}

/** Whether `line` is the opening of a verdict for pull request `number`, whatever its head and its word. */
function opensVerdictFor(line: string, number: number): boolean {
  return line.startsWith(`**Review of #${number} at `);
}

/**
 * Whether the file at `path` is a verdict a reviewer wrote for pull request `number`, by its first line: the one it posted, a draft of it, or the copy the door keeps of one it refused.
 * @param path the file's path
 * @param number the pull request's number
 */
export function isVerdictFileFor(path: string, number: number): boolean {
  const json = jsonVerdictIn(path);
  const line = json === null ? firstLineOfFile(path) : firstLineOf(json.body);
  return line !== null && opensVerdictFor(line, number);
}

/** The newer of the verdict files `known` and `candidate`, either of which may be null: `known` when they are as new. */
function newerOf(known: VerdictFile | null, candidate: VerdictFile | null): VerdictFile | null {
  if (candidate === null) return known;
  return known === null || candidate.at > known.at ? candidate : known;
}

/** When the file at `path` was last modified, in milliseconds, or null when it cannot be read. */
function modifiedAt(path: string): number | null {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return null;
  }
}

/** The first line of the file at `path`, read from its first 512 bytes, or null when it cannot be read. */
function firstLineOfFile(path: string): string | null {
  let fd: number | null = null;
  try {
    fd = openSync(path, "r");
    return firstLineOfDescriptor(fd);
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** The first line of the open file `fd`, read from its first 512 bytes. */
function firstLineOfDescriptor(fd: number): string {
  const buffer = Buffer.alloc(512);
  return buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, 0)).toString("utf8").split("\n", 1)[0];
}

/** The files directly in `directory`, by path, and none when it cannot be listed. */
function filesIn(directory: string): string[] {
  try {
    return readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(directory, entry.name));
  } catch {
    return [];
  }
}

/** The folders directly in `directory` a reviewer's files may be in: not dot-folders, and not `node_modules`. */
function foldersIn(directory: string): string[] {
  try {
    return readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules")
      .map((entry) => join(directory, entry.name));
  } catch {
    return [];
  }
}

/** The verdict word of a verdict file whose opener is a verdict for `head`, and null for any other file (A11-83). `context` is the port's, and `file` the verdict file's path. */
export function verdictWordOf(context: Context, file: string, head: string): DoorWord | null {
  const line = firstLineOfFile(file);
  if (line === null) return null;
  const { verdict } = boardOf(context);
  const read = verdict.reviewVerdict(line);
  return verdict.headMatches(read.head, head) ? doorWordOf(read.verdict) : null;
}
