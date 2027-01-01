/**
 * The diff of what a builder left against the task tree it started from. The builder wrote its folder, so git never takes that folder's repository as its own: the task tree's
 * repository is read, with the builder's files as its work tree and an index and object store of their own, which are removed again. A link is recorded as a link, never followed.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import type { StagingGit } from "./judge.types.ts";

const BIG_BUFFER = 64 * 1024 * 1024;

/**
 * The diff of the files in `tree` against the `HEAD` of `base`, as text. Nothing is written to either folder.
 * @param base the task tree, as the run made it
 * @param tree the folder a builder left
 */
export function treeDiff(base: string, tree: string): string {
  const scratch = mkdtempSync(join(tmpdir(), "atomaut-judge-diff-"));
  try {
    return diffThrough(scratch, base, tree);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** Reads the diff of `tree` against `base` through an index and an object store in `scratch`. */
function diffThrough(scratch: string, base: string, tree: string): string {
  const objects = join(scratch, "objects");
  mkdirSync(objects);
  const environment = sandboxGitEnvironment({
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_INDEX_FILE: join(scratch, "index"),
    GIT_OBJECT_DIRECTORY: objects, GIT_ALTERNATE_OBJECT_DIRECTORIES: join(base, ".git", "objects"),
  });
  const words = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", `--git-dir=${join(base, ".git")}`, `--work-tree=${tree}`];
  const git: StagingGit = (command) =>
    execFileSync("git", [...words, ...command], { cwd: tree, env: environment, encoding: "utf8", maxBuffer: BIG_BUFFER, stdio: ["ignore", "pipe", "pipe"] });
  return stagedDiff(git);
}

/** Stages every file with `git`, which works in the builder's folder, and answers what differs from the task. */
function stagedDiff(git: StagingGit): string {
  git(["read-tree", "HEAD"]);
  git(["add", "--all"]);
  return git(["diff", "--cached", "--text", "--no-ext-diff", "--no-textconv", "--no-renames", "--no-color", "HEAD"]);
}
