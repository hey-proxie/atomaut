/**
 * Test support: a throwaway repository whose history is written by one `git fast-import`, so a fixture of many commits starts two programs and not two for each commit.
 */
import { execFileSync } from "node:child_process";
import { sandboxGitEnvironment } from "../../lib/git-env.ts";

/** One commit: the ref it is made on, what it writes and removes, and the commits (by their place in the list, from 1) it starts from and merges. */
export type HistoryCommit = Readonly<{ ref: string; message: string; from?: number; merge?: number; files?: Record<string, string>; remove?: readonly string[] }>;

const COMMITTER = "committer t <t@example.invalid> 1700000000 +0000";

/**
 * Makes `dir` a repository on `main` that holds `commits`. No file is checked out.
 * @param dir the empty folder the repository is made in
 * @param commits the commits, in the order they are made
 */
export function importHistory(dir: string, commits: readonly HistoryCommit[]): void {
  const env = sandboxGitEnvironment({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir, env });
  execFileSync("git", ["fast-import", "--quiet"], { cwd: dir, env, input: commits.map(commitText).join("") });
}

/** `text` as fast-import takes it: its length in bytes, then the bytes. */
const data = (text: string): string => `data ${Buffer.byteLength(text)}\n${text}\n`;

function commitText(commit: HistoryCommit, index: number): string {
  const starts = [commit.from === undefined ? "" : `from :${commit.from}\n`, commit.merge === undefined ? "" : `merge :${commit.merge}\n`];
  const removed = (commit.remove ?? []).map((path) => `D ${path}\n`);
  const written = Object.entries(commit.files ?? {}).map(([path, text]) => `M 100644 inline ${path}\n${data(text)}`);
  return [`commit ${commit.ref}\n`, `mark :${index + 1}\n`, `${COMMITTER}\n`, data(commit.message), ...starts, ...removed, ...written, "\n"].join("");
}
