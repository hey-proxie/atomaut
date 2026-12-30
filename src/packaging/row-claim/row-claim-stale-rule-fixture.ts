/**
 * The fixtures the stale-rule tests share: the tool's own root and its repository, a throwaway git repository, a fresh import of the guard,
 * and a removal that runs after a test's steps.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { workTreeOf } from "../../row-claim/stale-rule-guard/git-comparison.ts";
import type { CommitFileOptions, GitRunner, SyntheticRepository, TestSteps } from "./row-claim-stale-rule-fixture.types.ts";

/**
 * THE TOOL'S ROOT AND ITS REPOSITORY, found from this file's own location and git, never by counting directories (#3041). `src/packaging/..` is
 * the tool root in the standalone `agent-org` repository AND in the project's `packages/agent-org/`; `PREFIX` is what lies between it and the
 * repository root: empty in the first, `packages/agent-org` in the second.
 */
export const TOOL_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const REPO = workTreeOf(TOOL_ROOT) as string;
export const PREFIX = relative(REPO, TOOL_ROOT).split(sep).join("/");
export const at = (path: string) => (PREFIX === "" ? path : `${PREFIX}/${path}`);

export const setRef = (root: string, ref: string, sha: string) =>
  execFileSync("git", ["update-ref", ref, sha], { cwd: root, env: sandboxGitEnvironment(), stdio: "pipe" });

/**
 * An import of a path built at run time, which rstest cannot resolve as a bare absolute path (it looks for the module under its own dist) but imports as a `file:` URL.
 * The query keeps one fixture's copy from being another's (`import.meta.url` is the point of these tests).
 * @param path the absolute path of the module to import
 * @param query the query string that keeps one fixture's copy apart from another's
 */
export function importFresh(path: string, query: string) {
  return import(`${pathToFileURL(path).href}?${query}`);
}

/**
 * A REAL GIT REPOSITORY, not a stubbed `run`. The thing under test is a claim about what `git rev-list`
 * and `git diff` say over a pathspec, and a hand-written stub of git is a second copy of the predicate
 * wearing git's name -- it would agree with whatever I believed while writing it. `-c user.name=` is
 * per-invocation: a CI runner has no global identity and `commit` refuses without one.
 */
export function syntheticRepository(): SyntheticRepository {
  const root = mkdtempSync(join(tmpdir(), "a11y-stale-rule-"));
  const git = fixtureGit(root, sandboxGitEnvironment());
  git(["init", "--quiet", "-b", "main"]);
  return { root, commit: (path, text) => commitFile({ root, git, path, text }) };
}

function fixtureGit(root: string, environment: ReturnType<typeof sandboxGitEnvironment>): GitRunner {
  return (commandArguments: string[]) =>
    execFileSync("git", ["-c", "user.name=stale-rule-fixture", "-c", "user.email=fixture@example.invalid",
      ...commandArguments], { cwd: root, encoding: "utf8", env: environment, stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function commitFile({ root, git, path, text }: CommitFileOptions): string {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
  git(["add", path]);
  git(["commit", "--quiet", "-m", `touch ${path}`]);
  return git(["rev-parse", "HEAD"]);
}

export function removingAfter(root: string, body: TestSteps) {
  try {
    body();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
