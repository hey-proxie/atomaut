/**
 * Finds a reviewer's verdict file in its checkout, by what the file says of itself: the newest file for a pull request at a head, and the verdict word a file opens with.
 */
import type { Dirent } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { extname, join } from "node:path";

import { boardOf } from "./port-context.ts";
import type { Context } from "./port-context.types.ts";
import type { Candidate, Search, VerdictFile, WantedVerdict } from "./verdict-files.types.ts";
import { markdownOfJsonVerdict } from "./verdict-json.ts";
import type { JsonVerdict } from "./verdict-json.types.ts";
import type { FileSaid, VerdictReader } from "./verdict-reader.types.ts";

/** The extensions a reviewer writes its verdict with; a file with another is never opened (HEY-535). */
const VERDICT_EXTENSIONS: ReadonlySet<string> = new Set([".md", ".markdown", ".txt", ".json"]);

const isVerdictName = (path: string): boolean => VERDICT_EXTENSIONS.has(extname(path).toLowerCase());

/**
 * THE VERDICT FILE A REVIEWER WROTE FOR `head` (A11-83). The role file asks the reviewer to write its verdict to a file and post it through the door, and names no path, so the file is found by
 * what it says: the newest file, at the checkout's top or one folder down, whose first line is the verdict line for pull request `number` at `head` (`headMatches`, a prefix either way). Null
 * when there is none. ONLY WHAT CAN BE A VERDICT IS OPENED (HEY-535): a verdict's extension, written after `since`, and not already known from its size and time. One file is read at a time, so a slow disk holds one thread of Node's pool and not all of them.
 * What is gone is forgotten before the reads, which may remember a Markdown file written after the listing.
 * @param tree the checkout searched
 * @param wanted the pull request and head the file must be for, and the board's verdict reader
 * @param search the reader and the time the checkout was made ready
 */
export async function verdictFileIn(tree: string, wanted: WantedVerdict, search: Search): Promise<string | null> {
  const paths = await verdictNamesIn(tree);
  search.reader.forget(tree, new Set(paths));
  let found: VerdictFile | null = null;
  for (const path of paths) found = newerOf(found, await verdictFileAt(path, wanted, search));
  return found?.path ?? null;
}

/** The files at the top of `tree` and one folder down whose name a verdict may have. */
async function verdictNamesIn(tree: string): Promise<string[]> {
  const top = await entriesOf(tree);
  const files = filesAmong(tree, top);
  for (const folder of foldersAmong(tree, top)) files.push(...filesAmong(folder, await entriesOf(folder)));
  return files.filter(isVerdictName);
}

/** The verdicts the door posts (`pr-review-verdict.sh`), each the word the parser reads. */
const DOOR_WORDS = ["convinced", "not-convinced", "needs-decision"] as const;
type DoorWord = (typeof DOOR_WORDS)[number];

/** `verdict` as the door's word, or null when the door posts no such verdict. */
const doorWordOf = (verdict: string): DoorWord | null => DOOR_WORDS.find((word) => word === verdict) ?? null;

/** The verdict file at `path` for what is `wanted` (a pull request at a head), read through `reader`, or null when it is not one, is no newer than `since`, or has been removed since it was listed (not a file to post). A verdict written as JSON answers with the Markdown file of its body (HEY-443). */
async function verdictFileAt(path: string, wanted: WantedVerdict, { reader, since }: Search): Promise<VerdictFile | null> {
  const candidate = await candidateAt(path);
  if (candidate === null || isAsOld(candidate, since)) return null;
  const said = await reader.saidBy(path, candidate.stamp);
  if (said === null) return null;
  if ("line" in said) return isVerdictLine(said.line, wanted) ? { path, at: candidate.stamp.mtimeMs } : null;
  return isWantedJson(said.json, wanted) ? markdownBeside(reader, path, said.json) : null;
}

const isAsOld = ({ stamp }: Candidate, since: number | null): boolean => since !== null && stamp.mtimeMs <= since;

/** The Markdown file of the JSON verdict at `path`, whose text is `body`, kept in `reader`'s memory when just written, so the next look opens nothing. */
async function markdownBeside(reader: VerdictReader, path: string, { body }: JsonVerdict): Promise<VerdictFile | null> {
  const beside = await markdownOfJsonVerdict(path, body);
  if (beside === null) return null;
  const { target, written } = beside;
  if (written !== null) reader.remember(target, { size: written.size, mtimeMs: written.mtimeMs, said: { line: firstLineOf(body) } });
  const dated = await candidateAt(target);
  return dated === null ? null : { path: target, at: dated.stamp.mtimeMs };
}

/** The regular file at `path` with its stamp, or null when it is none or cannot be read. */
async function candidateAt(path: string): Promise<Candidate | null> {
  try {
    const stats = await stat(path);
    return stats.isFile() ? { path, stamp: { size: stats.size, mtimeMs: stats.mtimeMs } } : null;
  } catch {
    return null;
  }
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

/** Whether `line` is the opening of a verdict for pull request `number`, whatever its head and its word. */
function opensVerdictFor(line: string, number: number): boolean {
  return line.startsWith(`**Review of #${number} at `);
}

const lineSaid = (said: FileSaid): string => ("line" in said ? said.line : firstLineOf(said.json.body));

/**
 * Whether the file at `path` is a verdict a reviewer wrote for pull request `number`, by its first line: the one it posted, a draft of it, or the copy the door keeps of one it refused. NO TIME BOUND: a verdict for an earlier head is older than the checkout.
 * @param reader reads the file
 * @param path the file's path
 * @param number the pull request's number
 */
export async function isVerdictFileFor(reader: VerdictReader, path: string, number: number): Promise<boolean> {
  const candidate = isVerdictName(path) ? await candidateAt(path) : null;
  if (candidate === null) return false;
  const said = await reader.saidBy(path, candidate.stamp);
  return said !== null && opensVerdictFor(lineSaid(said), number);
}

/** The newer of the verdict files `known` and `candidate`, either of which may be null: `known` when they are as new. */
function newerOf(known: VerdictFile | null, candidate: VerdictFile | null): VerdictFile | null {
  if (candidate === null) return known;
  return known === null || candidate.at > known.at ? candidate : known;
}

/** What `directory` lists, and nothing when it cannot be listed. */
async function entriesOf(directory: string): Promise<Dirent[]> {
  try {
    return await readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** The files among `entries` of `directory`, by path. */
const filesAmong = (directory: string, entries: readonly Dirent[]): string[] => entries.filter((entry) => entry.isFile()).map((entry) => join(directory, entry.name));

/** The folders among `entries` of `directory` a reviewer's files may be in: not dot-folders, and not `node_modules`. */
const foldersAmong = (directory: string, entries: readonly Dirent[]): string[] =>
  entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules").map((entry) => join(directory, entry.name));

/** The verdict word of a verdict file whose opener is a verdict for `head`, and null for any other file (A11-83). `context` is the port's, and `file` the verdict file's path. */
export async function verdictWordOf(context: Context, file: string, head: string): Promise<DoorWord | null> {
  const candidate = await candidateAt(file);
  const said = candidate === null ? null : await context.verdicts.saidBy(file, candidate.stamp);
  if (said === null || !("line" in said)) return null;
  const { verdict } = boardOf(context);
  const read = verdict.reviewVerdict(said.line);
  return verdict.headMatches(read.head, head) ? doorWordOf(read.verdict) : null;
}
