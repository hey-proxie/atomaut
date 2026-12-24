// @ts-check
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/** The longest diff said in full: a launcher or a unit is a few lines, and a runaway one must not flood the update's log. */
const MAX_DIFF_LINES = 60;
/** A diff of more cells than this is not computed: the lines are counted instead. */
const MAX_DIFF_CELLS = 4_000_000;
/** The mode of a kept copy when the caller names none: a unit somebody edited by hand may carry a secret in an `Environment=` line, and the file it replaced may have been private. */
const PRIVATE = 0o600;
/** A line that sets a value named like a secret, to the `=`: what follows it is not said in a log. */
const SECRET_ASSIGNMENT = /((?:token|secret|password|passwd|credential|api[_-]?key|private[_-]?key)[A-Za-z0-9_]*=).*/i;

export type KeepDeps = Readonly<{
  read?: typeof readFileSync;
  readDir?: typeof readdirSync;
  write?: typeof writeFileSync;
  now?: () => Date;
  out?: (line: string) => void;
}>;

/**
 * `20261027T211500Z`: the stamp `install-reviewer-bin.sh` puts on its copies.
 * @param when the moment the copy is kept
 */
export const stampOf = (when: Date): string => when.toISOString().replace(/\.\d+Z$/, "Z").replace(/[-:]/g, "");

/**
 * KEEP `previous`, the text `target` holds now, beside `target` before `next` replaces it, and say what changes. Nothing for a target that held nothing or already holds `next`.
 * A file somebody edited on the host is not lost: the previous text stays beside the new one. A text already kept beside the target is not kept again, so an install
 * that runs every ten minutes over a file that keeps coming back different cannot fill the directory.
 * @param target the file that is about to be replaced
 * @param change the text being replaced and the text replacing it
 * @param change.previous what the target holds now, read before it is written, or null when nothing is there
 * @param change.next the text that will replace it
 * @param [deps] the seams the copy is kept with; `mode` is the mode of the copy kept: the target's own, so a kept program is still one
 * @returns the path of the copy kept, or null when none was needed or one is already there
 */
export function keepPrevious(target: string, { previous, next }: { previous: string | null; next: string }, deps: KeepDeps & { mode?: number } = {}): string | null {
  const { read = readFileSync, readDir = readdirSync, write = writeFileSync, now = () => new Date(), out = (line: string) => process.stdout.write(`${line}\n`), mode = PRIVATE } = deps;
  if (previous === null || previous === next) return null;
  for (const line of describeChange(previous, next)) out(`  ${target}: ${line}`);
  const taken = keptBeside(target, readDir);
  if (taken.some((name) => textIfThere(join(dirname(target), name), read) === previous)) {
    out(`kept nothing new beside ${target}: a copy of the previous text is already there`);
    return null;
  }
  return writeKept({ kept: uniqueName(target, stampOf(now()), taken), target, previous }, { write, out, mode });
}

function writeKept({ kept, target, previous }: { kept: string; target: string; previous: string }, { write, out, mode }: { write: typeof writeFileSync; out: (line: string) => void; mode: number }): string {
  write(kept, previous, { mode });
  out(`kept the previous ${target} at ${kept}`);
  return kept;
}

/**
 * `<target>.bak-<stamp>`, or with `-2`, `-3` ... when two different texts are kept within the same second: a copy kept is never overwritten.
 * @param target the file the copy is kept beside
 * @param stamp the stamp the copy's name carries
 * @param taken the names beside the target that are already copies kept of it
 */
function uniqueName(target: string, stamp: string, taken: readonly string[]): string {
  const base = `${basename(target)}.bak-${stamp}`;
  const name = [base, ...Array.from({ length: taken.length + 1 }, (_, i) => `${base}-${i + 2}`)].find((candidate) => !taken.includes(candidate)) ?? base;
  return join(dirname(target), name);
}

/**
 * The names beside `target` that are copies kept of it, `<target>.bak-<stamp>`; none when the directory cannot be listed.
 * @param target the file the copies are kept beside
 * @param readDir the directory lister
 */
function keptBeside(target: string, readDir: typeof readdirSync): string[] {
  try {
    return (readDir(dirname(target)) as unknown[]).map(String).filter((name) => name.startsWith(`${basename(target)}.bak-`));
  } catch {
    return [];
  }
}

/** `line` as a log may say it: what follows a name like a secret's is left out. */
export const withoutSecret = (line: string): string => line.replace(SECRET_ASSIGNMENT, "$1<not logged>");

/**
 * The diff as the lines to say: the first {@link MAX_DIFF_LINES}, and a count of the rest.
 * @param previous the text the file held
 * @param next the text that replaces it
 */
function describeChange(previous: string, next: string): string[] {
  const lines = changedLines(previous, next).map(withoutSecret);
  return lines.length <= MAX_DIFF_LINES ? lines : [...lines.slice(0, MAX_DIFF_LINES), `(${lines.length - MAX_DIFF_LINES} more changed lines)`];
}

/**
 * The lines that differ, `- ` for a line the previous text had and `+ ` for one the new text has, in order. The longest common subsequence is the unchanged part; a diff of a pair
 * too large to compare says how many lines each has instead.
 * @param previous the text the file held
 * @param next the text that replaces it
 */
export function changedLines(previous: string, next: string): string[] {
  const [before, after] = [previous.split("\n"), next.split("\n")];
  if (before.length * after.length > MAX_DIFF_CELLS) return [`(too large to compare: ${before.length} lines became ${after.length})`];
  return walkDiff(before, after, commonLengths(before, after));
}

function commonLengths(before: readonly string[], after: readonly string[]): Uint32Array {
  const width = after.length + 1;
  const common = new Uint32Array((before.length + 1) * width);
  for (let beforeRow = before.length - 1; beforeRow >= 0; beforeRow--) {
    for (let afterColumn = after.length - 1; afterColumn >= 0; afterColumn--) {
      common[beforeRow * width + afterColumn] = before[beforeRow] === after[afterColumn] ? common[(beforeRow + 1) * width + afterColumn + 1] + 1 : Math.max(common[(beforeRow + 1) * width + afterColumn], common[beforeRow * width + afterColumn + 1]);
    }
  }
  return common;
}

function walkDiff(before: readonly string[], after: readonly string[], common: Uint32Array): string[] {
  const width = after.length + 1;
  const lines: string[] = [];
  let [beforeIndex, afterIndex] = [0, 0];
  const takeBefore = (): boolean => afterIndex >= after.length || (beforeIndex < before.length && common[(beforeIndex + 1) * width + afterIndex] >= common[beforeIndex * width + afterIndex + 1]);
  while (beforeIndex < before.length || afterIndex < after.length) {
    if (beforeIndex < before.length && afterIndex < after.length && before[beforeIndex] === after[afterIndex]) { [beforeIndex, afterIndex] = [beforeIndex + 1, afterIndex + 1]; continue; }
    if (takeBefore()) lines.push(`- ${before[beforeIndex++]}`);
    else lines.push(`+ ${after[afterIndex++]}`);
  }
  return lines;
}

/**
 * The text of `path`, or null when it is not there or cannot be read.
 * @param path the file to read
 * @param read the file reader
 */
export function textIfThere(path: string, read: typeof readFileSync = readFileSync): string | null {
  try {
    return String(read(path, "utf8"));
  } catch {
    return null;
  }
}
