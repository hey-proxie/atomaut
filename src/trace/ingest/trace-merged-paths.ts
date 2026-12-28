/**
 * The paths each merged pull request changed, read from the checkout's `git log` (no `gh` call): the merge commit's difference from its first parent, keyed by repository and number.
 */
import { execFileSync } from "node:child_process";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { GH_MAX_BUFFER } from "../github-reads/github-budget.ts";
import type { MergePathsRead, MergePathsResult, MergeSectionSink } from "./trace-merged-paths.types.ts";

/** A pull request lands as a merge commit (`Merge pull request #n from ...`) or, in the early weeks of the history, as a squash commit whose subject ends `(#n)`. */
const MERGE_SUBJECT = /^Merge pull request #(\d+) |\(#(\d+)\)$/;

/**
 * The paths of every pull request merged into the primary repository since `since`, read from the checkout's own `origin/main` (as last fetched, no `gh` call). `note` says why none was read.
 * @param reading the checkout, the repository of the rows, and the start of the window
 * @param reading.checkout the checkout whose origin/main is read
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.since the earliest merge time
 */
export function readMergePaths({ checkout, rowRepo, since }: MergePathsRead): MergePathsResult {
  try {
    const text = execFileSync("git", ["-C", checkout, "log", "origin/main", "--first-parent", "-m", `--since=${new Date(since).toISOString()}`, "--format=@@%x09%H%x09%s", "--name-only"], { encoding: "utf8", maxBuffer: GH_MAX_BUFFER, stdio: ["ignore", "pipe", "pipe"], env: sandboxGitEnvironment() });
    return { paths: parseMergePaths(text, rowRepo), note: null };
  } catch (error) {
    return { paths: new Map(), note: `changed paths not read, so no row before a move is placed on a package: git -C ${checkout} log origin/main failed (${(error as Error).message.split("\n", 1)[0]})` };
  }
}

/**
 * The paths each merged pull request changed, from `git log --first-parent -m --name-only` text (the merge commit's difference from its first parent, which is the pull request's own change; a squash
 * commit's own). A commit whose subject names no pull request is not one's and is left out. Keys are `<repo>#<number>`, as the aggregate looks them up.
 * A commit that appears in more than one section (`-m` without `--first-parent` repeats a merge commit once per parent, the first parent's first) keeps its FIRST section: a later parent's diff
 * is not the pull request's change and must not replace it.
 * `text` is the output of `git log --format=@@%x09%H%x09%s`.
 * @param text the output of git log, as described above
 * @param rowRepository the repository whose pull requests are keyed
 */
export function parseMergePaths(text: string, rowRepository: string): Map<string, string[]> {
  const paths: Map<string, string[]> = new Map();
  const seen = new Set<string>();
  let current: string[] | null = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("@@\t")) current = openMergeSection(line, { rowRepository, seen, paths });
    else if (current && line.trim()) current.push(line.trim());
  }
  return paths;
}

function openMergeSection(line: string, { rowRepository, seen, paths }: MergeSectionSink): string[] | null {
  const [sha, ...subject] = line.slice("@@\t".length).split("\t");
  const found = MERGE_SUBJECT.exec(subject.join("\t"));
  const number = found?.[1] ?? found?.[2];
  const section: string[] | null = number && !seen.has(sha) ? [] : null;
  seen.add(sha);
  if (number && section) paths.set(`${rowRepository}#${number}`, section);
  return section;
}
