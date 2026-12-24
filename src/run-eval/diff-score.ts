// @ts-check

/** The folders whose files are named by their author, compared by folder. */
const AUTHOR_NAMED = [".changeset/", ".acceptance/"];

/** A diff, read: each file it changes (as compared, see `comparedPath`) with its changed lines, `+text` or `-text`, trimmed. */
export type ReadDiff = ReadonlyMap<string, readonly string[]>;

/**
 * The path a `diff --git a/x b/y` header names: the new side, which a rename moves to and a deletion keeps. A path git quotes (`"b/with space"`) is read inside its quotes. The
 * diffs read here are written with the default `a/` and `b/` prefixes (`workerDiff` and GitHub's compare both are). PURE.
 * @param line the `diff --git` header line
 */
const headerPath = (line: string): string | null => / "b\/(.+)"$/.exec(line)?.[1] ?? / b\/(.+)$/.exec(line)?.[1] ?? null;

/**
 * Whether a line of a hunk adds or removes a line. PURE.
 * @param line a line of a hunk
 */
const isChangedLine = (line: string): boolean => line.startsWith("+") || line.startsWith("-");

/**
 * The files and changed lines of a unified diff, as `git diff` writes it. A line outside a hunk (headers, `index`, `+++`) is no changed line. PURE.
 * @param diff the unified diff text
 */
export function readDiff(diff: string): ReadDiff {
  const files = new Map<string, string[]>();
  let state: DiffReadState = { lines: null, inHunk: false };
  for (const line of diff.split("\n")) state = readDiffLine(files, state, line);
  return files;
}

/** Where the reading of a diff stands: the changed lines of the file the last header named, and whether a hunk is open. */
type DiffReadState = { lines: string[] | null; inHunk: boolean; };

function readDiffLine(files: Map<string, string[]>, state: DiffReadState, line: string): DiffReadState {
  if (line.startsWith("diff --git ")) return { lines: openFileOfHeader(files, line), inHunk: false };
  if (line.startsWith("@@")) return { ...state, inHunk: true };
  if (state.inHunk && state.lines !== null && isChangedLine(line)) noteChanged(state.lines, line);
  return state;
}

function noteChanged(lines: string[], line: string): void {
  const text = line.slice(1).trim();
  if (text !== "") lines.push(`${line[0]}${text}`);
}

/** The list in `files` that the changed lines under the `diff --git` header `line` go to, added when new, or null when it names no path. */
function openFileOfHeader(files: Map<string, string[]>, line: string): string[] | null {
  const path = headerPath(line);
  if (path === null) return null;
  const compared = comparedPath(path);
  const lines = files.get(compared) ?? [];
  files.set(compared, lines);
  return lines;
}

/**
 * The path a file is compared under: its folder, for a file its author names. PURE.
 * A changeset or acceptance file is named by whoever wrote it, so the worker's and the merged pull request's copies differ only in name.
 * @param path a changed file's path
 */
export function comparedPath(path: string): string {
  const folder = AUTHOR_NAMED.find((prefix) => path.startsWith(prefix) && !path.slice(prefix.length).includes("/") && path.endsWith(".md"));
  return folder === undefined ? path : `${folder}*`;
}

/**
 * The share of changed lines the two diffs have in common, from 0 to 1: the multiset intersection over the union. `null` when neither changes a line, which has nothing to
 * compare; a worker that changed nothing against a merged diff that changed something scores 0. PURE.
 * It is a weak signal, since tests and the reviewer's verdict weigh more, so it stays simple and deterministic.
 * @param worker the worker's diff, read
 * @param merged the merged pull request's diff, read
 */
export function similarity(worker: ReadDiff, merged: ReadDiff): number | null {
  const workerLines = lineCounts(worker);
  const mergedLines = lineCounts(merged);
  let shared = 0;
  let either = 0;
  for (const key of new Set([...workerLines.keys(), ...mergedLines.keys()])) {
    shared += Math.min(workerLines.get(key) ?? 0, mergedLines.get(key) ?? 0);
    either += Math.max(workerLines.get(key) ?? 0, mergedLines.get(key) ?? 0);
  }
  return either === 0 ? null : shared / either;
}

/**
 * The changed lines of a read diff as counts of `file \t +text`. PURE.
 * @param read a diff read by `readDiff`
 */
function lineCounts(read: ReadDiff): Map<string, number> {
  const counts = new Map<string, number>();
  for (const [file, lines] of read) {
    for (const line of lines) counts.set(`${file}\t${line}`, (counts.get(`${file}\t${line}`) ?? 0) + 1);
  }
  return counts;
}

/**
 * The files the worker changed that the merged diff did not, sorted: its scope beyond the ticket's merged work. PURE.
 * @param worker the worker's diff, read
 * @param merged the merged pull request's diff, read
 */
export function filesOutside(worker: ReadDiff, merged: ReadDiff): string[] {
  return [...worker.keys()].filter((file) => !merged.has(file)).sort();
}
