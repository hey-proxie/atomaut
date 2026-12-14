// @ts-check
// module: one worktree per repository a ticket was queued to, all on the ticket's branch, each from that repository's live default branch
//
// THE DEFAULT BRANCH IS ASKED OF THE REMOTE, NOT READ OFF THE CLONE. A clone's `origin/HEAD` is set when it is cloned and never moves by itself:
// measured 2026-10-13, a clone of `nbl-ui-agent-platform` still said `main` while GitHub's default was `develop`. `ls-remote --symref` asks GitHub.
//
// ASYNCHRONOUS, because a fetch of a large repository takes seconds and the pool runs inside the board's server, which must keep answering.
//
// A BRANCH WHOSE FOLDER IS GONE IS ATTACHED AGAIN (HEY-84): the branch asked for is the ticket's own, so what it holds is an earlier run's work,
// which the command names to the worker. A branch checked out somewhere else is in use there, and is refused.
import { isStepBranch } from "./board-view/plan-steps.ts";
import { execFile } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { sandboxGitEnv } from "../lib/git-env.ts";

/** `git` run in `cwd`. Every call names its checkout: a `git` that names none asks whichever repository the process is in. */
export type Git = (cwd: string, args: string[]) => Promise<string>;

export const defaultGit: Git = (cwd, args) => new Promise((resolve, reject) => {
  // A command that fails keeps what it printed on the error, as `util.promisify(execFile)` does: `git merge-tree` exits 1 on a conflict and names the conflicted files on stdout (A11-286).
  execFile("git", args, { cwd, encoding: "utf8", env: sandboxGitEnv() }, (err, stdout, stderr) => (err ? reject(Object.assign(err, { stdout, stderr })) : resolve(stdout)));
});

/**
 * A worktree made or reused: its repository, path and base branch; when it was made from a stacked branch (`from`), the commit it was branched at;
 * and when it was attached to a branch that already existed, how many commits that branch holds and `origin/<base>` does not.
 */
export type Prepared = Readonly<{ repo: string; path: string; base: string; sha?: string; reattached?: number }>;

/**
 * A worktree of `clone` at `path` on a new `branch`, from the remote's default branch, freshly fetched, or from the remote's branch `from`, such
 * as the branch of a ticket this one is stacked on. A `branch` the clone already has is attached as it is ({@link reattachWorktree}).
 * REFUSES, starting nothing, when the path is taken or the branch is checked out elsewhere.
 */
export async function addWorktree({ repo, clone, path, branch, from }: { repo: string; clone: string; path: string; branch: string; from?: string },
  git: Git = defaultGit): Promise<Prepared> {
  if (existsSync(path)) throw new Error(`${repo}: ${path} already exists; a run that was cut short left it, so remove it or retry under another name`);
  const base = from ?? parseDefaultBranch(await git(clone, ["ls-remote", "--symref", "origin", "HEAD"]));
  await git(clone, ["fetch", "--quiet", "origin", base]);
  const exists = await git(clone, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).then(() => true, () => false);
  if (exists) return reattachWorktree({ repo, clone, path, branch, base }, git);
  await git(clone, ["worktree", "add", "--quiet", "-b", branch, path, `origin/${base}`]);
  // Recorded only for a stacked branch: the commit the worktree was branched at, which a later rebase is made from (`stack-rebase.ts`).
  if (from === undefined) return { repo, path, base };
  const sha = (await git(clone, ["rev-parse", `origin/${base}`])).trim();
  return { repo, path, base, sha };
}

/**
 * A worktree of `repo` at `path` on the `branch` that `clone` already has, after the folder an earlier run worked in was removed, made through `git`.
 * `base` is the branch its own commits are counted against. A folder deleted behind git's back is still registered, and `add` refuses its path until
 * that one registration is dropped. No `--force`: git itself refuses a locked registration.
 */
async function reattachWorktree({ repo, clone, path, branch, base }: { repo: string; clone: string; path: string; branch: string; base: string }, git: Git): Promise<Prepared> {
  const registered = await registeredWorktrees(clone, git);
  const elsewhere = registered.find((tree) => tree.branch === branch && realLocation(tree.path) !== realLocation(path));
  if (elsewhere) throw new Error(`${repo}: branch ${branch} is checked out at ${elsewhere.path}, so it is not attached at ${path}`);
  if (registered.some((tree) => realLocation(tree.path) === realLocation(path))) await git(clone, ["worktree", "remove", path]);
  await git(clone, ["worktree", "add", "--quiet", path, branch]);
  const reattached = Number((await git(clone, ["rev-list", "--count", `origin/${base}..refs/heads/${branch}`])).trim());
  return { repo, path, base, reattached };
}

/** The worktrees `clone` has registered, read through `git`, whether or not their folders are still there, with the branch each is on. */
async function registeredWorktrees(clone: string, git: Git): Promise<{ path: string; branch: string | undefined }[]> {
  const blocks = (await git(clone, ["worktree", "list", "--porcelain"])).split("\n\n").filter((block) => block.startsWith("worktree "));
  return blocks.map((block) => ({ path: block.slice("worktree ".length, block.indexOf("\n")), branch: /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] }));
}

/** `path` with the links of its existing part followed, as git records a worktree, so that a folder that is gone still compares equal to its registration. */
function realLocation(path: string): string {
  if (existsSync(path)) return realpathSync(path);
  const parent = dirname(path);
  return parent === path ? path : join(realLocation(parent), basename(path));
}

/** The remote's default branch, e.g. `develop`, from `ls-remote --symref origin HEAD`. PURE over that command's output. */
export function parseDefaultBranch(lsRemote: string): string {
  const match = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(lsRemote);
  if (match === null) throw new Error(`the remote named no default branch: ${JSON.stringify(lsRemote.split("\n")[0])}`);
  return match[1];
}

/**
 * The worktree an earlier run of the same ticket left, to continue in on a retry: it must be at `path` and on `branch`. Throws when it is not,
 * because then it is not that run's. A worktree on the branch `from`, which a step stacked on it is made from, is moved to `branch` ({@link advanceWorktree}).
 */
export async function reuseWorktree({ repo, clone, path, branch, from }: { repo: string; clone: string; path: string; branch: string; from?: string }, git: Git = defaultGit): Promise<Prepared> {
  const on = (await git(path, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  if (on !== branch && isStepOn(branch, from, on)) return advanceWorktree({ repo, clone, path, branch, from }, git);
  if (on !== branch) throw new Error(`${repo}: ${path} is on ${on}, not ${branch}, so it is not this ticket's earlier run`);
  return { repo, path, base: parseDefaultBranch(await git(clone, ["ls-remote", "--symref", "origin", "HEAD"])) };
}

/** Whether `branch` is the branch of a plan step stacked on `from` (A11-557), and the worktree is still on `from`, the branch it is made from: `on`. PURE. */
const isStepOn = (branch: string, from: string | undefined, on: string): from is string => isStepBranch(branch) && on === from;

/**
 * The worktree an earlier step of the ticket left, at `path` on the branch `from`, moved to a new branch `branch` made from the remote's `from` in `clone` (A11-557), through `git`. A STEP STACKED ON THE STEP BEFORE IT works in the folder that step used, on a branch of its own.
 * REFUSES, changing nothing, when the worktree holds uncommitted work, which the earlier step's worker did not finish, or when `branch` exists in the clone already, since it is earlier work that is not reused. `repo` names the repository in the refusal.
 */
async function advanceWorktree({ repo, clone, path, branch, from }: { repo: string; clone: string; path: string; branch: string; from: string }, git: Git): Promise<Prepared> {
  if ((await git(path, ["status", "--porcelain"])).trim() !== "") throw new Error(`${repo}: ${path} holds uncommitted work on ${from}, so ${branch} is not made from it`);
  await git(clone, ["fetch", "--quiet", "origin", from]);
  const exists = await git(clone, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).then(() => true, () => false);
  if (exists) throw new Error(`${repo}: branch ${branch} already exists in ${clone}; it is earlier work, so it is not reused`);
  await git(path, ["checkout", "--quiet", "-b", branch, `origin/${from}`]);
  return { repo, path, base: from, sha: (await git(path, ["rev-parse", `origin/${from}`])).trim() };
}

/** Where a ticket's worktree for one repository goes: `<root>/<ticket>/<repo>`, so one ticket's repositories sit side by side. */
export function worktreePath(root: string, ticket: string, repo: string): string {
  return join(root, ticket, repo);
}

/** Keep a generated file out of the repository: add it to the clone's shared `info/exclude`, unless git already ignores it. */
export async function excludeFromGit(worktree: string, relative: string, { git = defaultGit, append = appendLine }: { git?: Git; append?: (path: string, line: string) => void } = {}): Promise<void> {
  const ignored = await git(worktree, ["check-ignore", "--quiet", relative]).then(() => true, () => false);
  if (ignored) return;
  const commonDir = (await git(worktree, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).trim();
  append(join(commonDir, "info", "exclude"), relative);
}

/** Add `line` to an exclude file, on a line of its own, once. */
function appendLine(path: string, line: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (text.split("\n").includes(line)) return;
  appendFileSync(path, `${text === "" || text.endsWith("\n") ? "" : "\n"}${line}\n`);
}
