/** THE MERGED DIFF OF EACH ROW, read from the checkouts' first-parent merges: the ground truth the answers are scored against. */
import { execFileSync } from "node:child_process";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import type { MergedDiff, MergeEntryPr, MergesOptions, MergeTotals, NumstatEntry, Run } from "../route-accuracy.types.ts";

/** A tracker named in a branch's tail: `…-agent-org-688` is that tracker's row 688, not a11ign's. */
const OTHER_TRACKERS = Object.freeze(["agent-org"]);

const MERGE_SUBJECT = /^Merge pull request #\d+ from \S+\/(\S+)$/;
const NOT_COUNTED = [".acceptance/", ".changeset/"];

const gitIn: Run = (repository, commandArguments) => execFileSync("git", ["-C", repository, ...commandArguments], { encoding: "utf8", env: sandboxGitEnvironment(), maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });

/**
 * THE MERGED DIFF OF EACH WANTED ROW across `repos`: every first-parent merge of `ref` whose branch ends in the row's number. A row merged more than once (a follow-up, a fix) is the union of its files and
 * the sum of its lines, with the merge count kept so it is printed. A path is namespaced by repository, so two repositories' `src/index.ts` are two files.
 * @param rows the row numbers whose merges are wanted
 * @param repos the checkouts to read merges from
 * @param options the reading's options
 * @param options.ref the ref whose first-parent merges are read, `origin/main` by default
 * @param options.run the git runner, which reads a checkout's output
 */
export function mergesOf(rows: ReadonlySet<number>, repos: readonly string[], { ref = "origin/main", run = gitIn }: MergesOptions = {}): Map<number, MergedDiff> {
  const files = new Map<number, Set<string>>();
  const lines = new Map<number, number>();
  const merges = new Map<number, number>();
  for (const repository of repos) {
    const entries = run(repository, ["log", "--first-parent", "--merges", "--format=%H%x09%s", ref]).split("\n");
    for (const entry of entries) {
      mergeEntry({ repository, entry, rows, files, lines, merges, run });
    }
  }
  return totalsOf({ files, lines, merges });
}

/**
 * The merged diff of each row, from the files, lines and merge count read for it.
 * @param totals the files, lines and merge counts, by row
 * @param totals.files the files each row's merges touched
 * @param totals.lines the lines each row's merges added and removed
 * @param totals.merges the merges each row has
 */
function totalsOf(totals: MergeTotals): Map<number, MergedDiff> {
  const diffs = new Map<number, MergedDiff>();
  for (const [row, count] of totals.merges) diffs.set(row, { files: totals.files.get(row)?.size ?? 0, lines: totals.lines.get(row) ?? 0, merges: count });
  return diffs;
}

function mergeEntry({ repository, entry, rows, files, lines, merges, run }: MergeEntryPr): void {
  const [hash, subject = ""] = entry.split("\t", 2);
  const row = rowOfMergeSubject(subject);
  if (row === undefined || !rows.has(row)) return;
  const stat = numstat(repository, hash, run);
  const seen = files.get(row) ?? new Set<string>();
  for (const { path } of stat) seen.add(`${repository}\0${path}`);
  files.set(row, seen);
  lines.set(row, (lines.get(row) ?? 0) + stat.reduce((total, { lines: added }) => total + added, 0));
  merges.set(row, (merges.get(row) ?? 0) + 1);
}

/**
 * The row a merge's branch was cut for: `agent/<slug>-<row>`. A tail naming another tracker (`…-agent-org-688`) is that tracker's row.
 * @param subject a merge commit's subject line
 */
export function rowOfMergeSubject(subject: string): number | undefined {
  const slug = MERGE_SUBJECT.exec(subject)?.[1];
  const digits = slug === undefined ? undefined : /-(\d+)$/.exec(slug);
  if (slug === undefined || digits === null || digits === undefined) return undefined;
  const before = slug.slice(0, digits.index);
  return OTHER_TRACKERS.some((tracker) => before.endsWith(tracker)) ? undefined : Number(digits[1]);
}

/**
 * `git diff --numstat <merge>^1 <merge>` less `.acceptance/` and `.changeset/`: the paths and the lines added plus removed of each (a binary file is 0 lines).
 * @param repository the checkout the merge is in
 * @param merge the merge commit's hash
 * @param run the git runner
 */
function numstat(repository: string, merge: string, run: Run): NumstatEntry[] {
  return run(repository, ["diff", "--numstat", `${merge}^1`, merge]).split("\n").filter((line) => line !== "").map((line) => {
    const [added, removed, ...path] = line.split("\t");
    return { path: path.join("\t"), lines: (Number(added) || 0) + (Number(removed) || 0) };
  }).filter(({ path }) => NOT_COUNTED.every((prefix) => !path.startsWith(prefix)));
}
