/**
 * The tree a builder works in: one commit made from the pre-work tree, with no remote, no other object and no link to the clone it was read from, so it has no future to read.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import type { Git } from "../../run-eval/sandbox.types.ts";
import type { TreeRequest } from "./task-tree.types.ts";

const BIG_BUFFER = 256 * 1024 * 1024;
/** One author and one date, so the same pre-work tree is the same commit in every run and both arms. */
/** Who commits in an eval: the task tree's one commit, and what a builder commits on it. */
export const TASK_AUTHOR = { GIT_AUTHOR_NAME: "eval", GIT_AUTHOR_EMAIL: "eval@example.invalid", GIT_COMMITTER_NAME: "eval", GIT_COMMITTER_EMAIL: "eval@example.invalid" };
const WHEN = { GIT_AUTHOR_DATE: "2000-01-01T00:00:00Z", GIT_COMMITTER_DATE: "2000-01-01T00:00:00Z" };
const OWN_SETTINGS = ["core.hooksPath=/dev/null", "core.autocrlf=false", "commit.gpgsign=false", "maintenance.auto=false", "gc.auto=0"];

/** Runs git with `commandArguments` in `cwd`, with no `GIT_*` redirect of the caller's. The host's configuration stays for a fetch, which may need its credential. */
export const git: Git = (commandArguments, cwd) =>
  execFileSync("git", [...OWN_SETTINGS.flatMap((setting) => ["-c", setting]), ...commandArguments], {
    cwd, env: sandboxGitEnvironment({ ...TASK_AUTHOR, ...WHEN }), encoding: "utf8", maxBuffer: BIG_BUFFER, stdio: ["ignore", "pipe", "pipe"],
  });

/**
 * Makes the task tree in `folder` and answers its one commit. `origin/main` names that commit too, so a repository's check of "what changed since main" sees the builder's work.
 * @param run runs git
 * @param request the tree to make
 * @param request.source where the history of `sha` is read from
 * @param request.sha the pre-work commit
 * @param request.folder where the tree is made
 * @param request.branch the branch the builder works on
 */
export function makeTaskTree(run: Git, request: TreeRequest): string {
  const { folder, branch } = request;
  mkdirSync(folder, { recursive: true });
  writePreWorkTree(run, request);
  return commitAsOne(run, folder, branch);
}

/** Writes, with the git of `run`, the files of the pre-work commit that `request` names into its folder, through a repository that is removed again with all it fetched. */
function writePreWorkTree(run: Git, request: TreeRequest): void {
  const scratch = `${request.folder}.source.git`;
  try {
    checkOutFrom(run, scratch, request);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** Fetches, with `run`, the commit `sha` of `source` into the bare repository `scratch`, and checks its files out into `folder`. */
function checkOutFrom(run: Git, scratch: string, { source, sha, folder }: TreeRequest): void {
  mkdirSync(scratch, { recursive: true });
  run(["init", "--quiet", "--bare", "."], scratch);
  run(["fetch", "--quiet", "--no-tags", "--depth=1", source, `+${sha}:refs/heads/main`], scratch);
  run([`--git-dir=${scratch}`, `--work-tree=${folder}`, "checkout", "--quiet", "--force", "main", "--", "."], folder);
}

function commitAsOne(run: Git, folder: string, branch: string): string {
  run(["init", "--quiet", `--initial-branch=${branch}`, "--template=", "."], folder);
  run(["add", "--all", "--force"], folder);
  run(["commit", "--quiet", "--allow-empty", "--message", "the task"], folder);
  run(["update-ref", "refs/remotes/origin/main", "HEAD"], folder);
  return run(["rev-parse", "HEAD"], folder).trim();
}
