/**
 * The fixtures of the end-to-end prune tests (`*.e2e.test.ts`): a real primary with `origin/main` set directly, no remote, and the trees built in it.
 * Removals write a log line, and this points that log at a temporary folder, never at the host's.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { fixtureGit as git } from "../lib/git/git-fixture.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { copiedRepository } from "../lib/test-runs/copied-repository-fixture.ts";
import { ACTIVITY_WINDOW_MS } from "./prune-limits.ts";
export { fixtureGit as git } from "../lib/git/git-fixture.ts";
import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import { REMOVAL_LOG_ENV } from "../worktree/worktree-removal.ts";

process.env[REMOVAL_LOG_ENV] = join(temporaryDirectoryForFile("prune-e2e-removal-log-"), "worktree-removals");


export const PRUNE_CLI = fileURLToPath(new URL("../prune-worktrees.ts", import.meta.url));

export const sha = (cwd: string, rev: string) => git(cwd, "rev-parse", "--verify", rev).trim();

/** Past the ten-minute command window (#220): the fixtures were built moments ago. */
export const QUIET = () => Date.now() + ACTIVITY_WINDOW_MS + 60_000;

/** Makes `root` a primary whose one commit, holding `files`, is `origin/main`. */
function primaryIn(root: string, files: Record<string, string>): string {
  git(root, "init", "--quiet", "-b", "main");
  for (const [file, content] of Object.entries(files)) writeFileSync(join(root, file), content);
  git(root, "add", ...Object.keys(files));
  git(root, "commit", "-q", "-m", "base");
  git(root, "update-ref", "refs/remotes/origin/main", "HEAD");
  return sha(root, "HEAD");
}

/** A primary with a tracked file to edit, and the real `.gitignore`'s rules so a stamp does not read dirty. */
export const buildPrimary = copiedRepository("prune-e2e-primary-", (root) => ({ root, tip: primaryIn(root, { ".gitignore": "node_modules\n.a11y-owner\n", "app.txt": "one\n" }) }));

/**
 * A worktree of `root` called `name` on a new `branch`, cut from main.
 *
 * @param root the primary checkout
 * @param name the tree's directory
 * @param branch its branch, `agent/<name>` when not given
 */
export function addTree(root: string, name: string, branch = `agent/${name}`): string {
  const path = join(root, name);
  git(root, "worktree", "add", "--quiet", "-b", branch, path, "main");
  return path;
}

/** Writes `file`, holding `content`, in the tree `path` and commits it. */
export function commitFile(path: string, file: string, content = `${file}\n`): void {
  writeFileSync(join(path, file), content);
  git(path, "add", file);
  git(path, "commit", "-q", "-m", `add ${file}`);
}

/** A merged clean tree, one with an uncommitted file, and a role tree: main has moved to the merged tree's commit. */
export const buildNamedTrees = copiedRepository("prune-e2e-trees-", (root) => {
  primaryIn(root, { "base.txt": "base\n" });
  const merged = addTree(root, "wt-merged-clean");
  commitFile(merged, "change.txt");
  git(root, "merge", "--ff-only", "--quiet", "agent/wt-merged-clean");
  git(root, "update-ref", "refs/remotes/origin/main", "HEAD");
  const dirtyUncommitted = addTree(root, "wt-dirty-uncommitted");
  writeFileSync(join(dirtyUncommitted, "wip.txt"), "not committed\n");
  return { root, merged, dirtyUncommitted, standing: addTree(root, "wt-standing", "dispatcher/merge") };
});

/**
 * Trees cut while the ignore rule matched a directory only, under a main that has since widened it to a symlink too. The link target holds a file, so a
 * delete that followed the link would show.
 */
export const buildPinnedIgnore = copiedRepository("prune-e2e-pinned-", (root) => {
  primaryIn(root, { "base.txt": "base\n", ".gitignore": "node_modules/\n" });
  const [pinned, genuine, alsoModified] = ["pinned", "genuine", "modified"].map((name) => addTree(root, `wt-${name}`, `agent/${name}`));
  const linkTarget = sharedNodeModules(root, [pinned, alsoModified]);
  writeFileSync(join(genuine, "notes.txt"), "work nobody has added yet\n");
  writeFileSync(join(alsoModified, "base.txt"), "edited, and tracked\n");
  writeFileSync(join(root, ".gitignore"), "node_modules\n");
  git(root, "commit", "-q", "-am", "#1983/#1994: unanchored, so a symlink matches too");
  git(root, "update-ref", "refs/remotes/origin/main", "HEAD");
  return { root, pinned, genuine, alsoModified, linkTarget };
});

function sharedNodeModules(root: string, trees: string[]): string {
  const linkTarget = join(root, "shared-node-modules");
  mkdirSync(join(linkTarget, "some-package"), { recursive: true });
  writeFileSync(join(linkTarget, "some-package", "index.js"), "module.exports = 1;\n");
  for (const path of trees) symlinkSync(linkTarget, join(path, "node_modules"));
  return linkTarget;
}

const ago = (windows: number) => new Date(Date.now() - windows * ACTIVITY_WINDOW_MS);

/**
 * Makes `tree` read as idle to a run of the command, which takes no clock and whose own `git status` rewrites an index it finds racily clean: age the tracked
 * files first, let one `git status` record them, then age the git directory to a time still newer than them.
 *
 * @param tree the worktree
 * @param tracked tracked files of it
 */
export function ageTree(tree: string, tracked: string[]): void {
  const gitDirectory = git(tree, "rev-parse", "--absolute-git-dir").trim();
  for (const file of tracked) utimesSync(join(tree, file), ago(3), ago(3));
  git(tree, "status", "--short");
  for (const file of ["index", "HEAD", "logs/HEAD"]) utimesSync(join(gitDirectory, file), ago(2), ago(2));
}

/**
 * Runs the command in `repositoryRoot`, on it, as a person or the hourly unit does, and returns how it ended.
 *
 * @param repositoryRoot the directory the command is pointed at
 * @param commandArguments the command-line flags, such as `--apply`
 */
export const runCli = (repositoryRoot: string, ...commandArguments: string[]) => runCliAs(sandboxGitEnvironment(), repositoryRoot, ...commandArguments);

/**
 * `runCli` under an environment of the caller's.
 *
 * @param environment the command's environment
 * @param repositoryRoot the directory the command is pointed at
 * @param commandArguments the command-line flags
 */
export function runCliAs(environment: Record<string, string | undefined>, repositoryRoot: string, ...commandArguments: string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [PRUNE_CLI, ...commandArguments, repositoryRoot], { cwd: repositoryRoot, env: environment, encoding: "utf8" });
  return { status, stdout, stderr };
}
