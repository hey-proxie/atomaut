// @ts-check
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { realLocation } from "../../lib/git/real-location.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { realExecAsync } from "../../plugins/programs/real-seams.ts";
import { isStepBranch } from "../board-view/steps/plan-steps.ts";
import type { Git } from "./index.types.ts";
import type { AdvanceSpec, ExcludeOptions, Prepared, ReattachSpec, Registered, WorktreeSpec } from "./worktree.types.ts";

/**
 * `git` runs asynchronously, because a fetch of a large repository takes seconds and the pool runs inside the board's server, which must keep answering. It is started on the program thread (HEY-660).
 * A command that fails keeps what it printed on the error, as `util.promisify(execFile)` does, since `git merge-tree` exits 1 on a conflict and names the conflicted files on stdout.
 * @param cwd the checkout the command runs in
 * @param arguments_ the arguments of the git command
 */
export const defaultGit: Git = async (cwd, arguments_) => {
  const scrubbed = sandboxGitEnvironment();
  const withoutEnvironment = Object.keys(process.env).filter((name) => !Object.hasOwn(scrubbed, name));
  const { status, stdout, stderr } = await realExecAsync("git", arguments_, { cwd, env: scrubbed as Record<string, string>, withoutEnv: withoutEnvironment, timeoutMs: 0, countedByCaller: true });
  if (status === 0) return stdout;
  throw Object.assign(new Error(`Command failed: git ${arguments_.join(" ")}\n${stderr}`), { code: status, stdout, stderr });
};

/**
 * A worktree of `clone` at `path` on a new `branch`, from the remote's default branch, freshly fetched, or from the remote's branch `from`, such
 * as the branch of a ticket this one is stacked on. A `branch` the clone already has is attached as it is ({@link reattachWorktree}).
 * REFUSES, starting nothing, when the path is taken or the branch is checked out elsewhere.
 * The commit is recorded only for a stacked branch, since a later rebase is made from the commit the worktree was branched at (`stack-rebase.ts`).
 * @param spec the worktree to make
 * @param spec.repo the repository's name, as the messages name it
 * @param spec.clone the clone the worktree is made from
 * @param spec.path the folder the worktree is made at
 * @param spec.branch the ticket's own branch
 * @param spec.from the stacked branch the worktree is made from, when the ticket is stacked
 * @param git runs git in a checkout
 */
export async function addWorktree({ repo, clone, path, branch, from }: WorktreeSpec, git: Git): Promise<Prepared> {
  if (existsSync(path)) throw new Error(`${repo}: ${path} already exists; a run that was cut short left it, so remove it or retry under another name`);
  const base = from ?? parseDefaultBranch(await git(clone, ["ls-remote", "--symref", "origin", "HEAD"]));
  await git(clone, ["fetch", "--quiet", "origin", base]);
  const exists = await didSucceed(git(clone, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]));
  if (exists) return reattachWorktree({ repo, clone, path, branch, base }, git);
  await git(clone, ["worktree", "add", "--quiet", "-b", branch, path, `origin/${base}`]);
  if (from === undefined) return { repo, path, base };
  const sha = await git(clone, ["rev-parse", `origin/${base}`]);
  return { repo, path, base, sha: sha.trim() };
}

/**
 * Whether a git command succeeds: a check that fails is a "no", not an error.
 * @param check the git command to ask
 */
async function didSucceed(check: Promise<string>): Promise<boolean> {
  try {
    await check;
    return true;
  } catch {
    return false;
  }
}

/**
 * A worktree of `repo` at `path` on the `branch` that `clone` already has, after the folder an earlier run worked in was removed, made through `git`.
 * The branch is attached as it is, and counted against `base`. A folder deleted behind git's back is still registered, and `add` refuses its path
 * until that one registration is dropped. No `--force`: git itself refuses a locked registration.
 * The branch asked for is the ticket's own, so what it holds is an earlier run's work, which the command names to the worker.
 * @param spec the worktree to reattach
 * @param spec.repo the repository's name, as the messages name it
 * @param spec.clone the clone the branch is in
 * @param spec.path the folder the worktree is attached at
 * @param spec.branch the ticket's own branch
 * @param spec.base the branch the counts are made against
 * @param git runs git in a checkout
 */
async function reattachWorktree({ repo, clone, path, branch, base }: ReattachSpec, git: Git): Promise<Prepared> {
  const registered = await registeredWorktrees(clone, git);
  const here = realLocation(path);
  const elsewhere = registered.find((tree) => tree.branch === branch && realLocation(tree.path) !== here);
  if (elsewhere) throw new Error(`${repo}: branch ${branch} is checked out at ${elsewhere.path}, so it is not attached at ${path}`);
  const stale = registered.find((tree) => realLocation(tree.path) === here);
  const pinned = stale === undefined ? undefined : await dropRegistration(clone, stale, git);
  await git(clone, ["worktree", "add", "--quiet", path, branch]);
  const reattached = await countCommits(clone, `origin/${base}..refs/heads/${branch}`, git);
  const behind = await countCommits(clone, `refs/heads/${branch}..origin/${base}`, git);
  return { repo, path, base, reattached, ...(behind > 0 && { behind }), ...(pinned !== undefined && { pinned }) };
}

/**
 * The worktrees `clone` has registered, read through `git`, whether or not their folders are still there.
 * @param clone the clone whose worktrees are listed
 * @param git runs git in a checkout
 */
async function registeredWorktrees(clone: string, git: Git): Promise<Registered[]> {
  const listing = await git(clone, ["worktree", "list", "--porcelain"]);
  const blocks = listing.split("\n\n").filter((block) => block.startsWith("worktree "));
  return blocks.map((block) => ({
    path: block.slice("worktree ".length, block.indexOf("\n")),
    head: /^HEAD (\S+)$/m.exec(block)?.[1] ?? "",
    branch: /^branch refs\/heads\/(.+)$/m.exec(block)?.[1],
  }));
}

/**
 * Unregister the worktree `tree`, whose folder is gone, from `clone`, through `git`. A detached HEAD is held by that registration alone, so its
 * commit is first put on a ref, which is returned.
 * @param clone the clone the worktree is registered in
 * @param tree the registered worktree whose folder is gone
 * @param git runs git in a checkout
 */
async function dropRegistration(clone: string, tree: Registered, git: Git): Promise<string | undefined> {
  const pinned = tree.branch === undefined ? `refs/salvage/detached-${tree.head}` : undefined;
  if (pinned !== undefined) await git(clone, ["update-ref", pinned, tree.head]);
  await git(clone, ["worktree", "remove", tree.path]);
  return pinned;
}

/**
 * How many commits `range` holds in `clone`, asked through `git`.
 * @param clone the clone the range is in
 * @param range the git revision range to count
 * @param git runs git in a checkout
 */
async function countCommits(clone: string, range: string, git: Git): Promise<number> {
  const count = await git(clone, ["rev-list", "--count", range]);
  return Number(count.trim());
}

/**
 * The remote's default branch, e.g. `develop`, from `ls-remote --symref origin HEAD`. The default branch is asked of the remote, not read off the clone, since a clone's `origin/HEAD` is set when it is cloned and never moves by itself.
 * @param lsRemote the output of `ls-remote --symref origin HEAD`
 */
export function parseDefaultBranch(lsRemote: string): string {
  const match = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(lsRemote);
  if (match === null) throw new Error(`the remote named no default branch: ${JSON.stringify(lsRemote.split("\n", 1)[0])}`);
  return match[1];
}

/**
 * The worktree an earlier run of the same ticket left, to continue in on a retry: it must be at `path` and on `branch`. Throws when it is not,
 * because then it is not that run's. A worktree on the branch `from`, which a step stacked on it is made from, is moved to `branch` ({@link advanceWorktree}).
 * @param spec the worktree an earlier run left
 * @param spec.repo the repository's name, as the messages name it
 * @param spec.clone the clone the worktree belongs to
 * @param spec.path the folder the worktree must be at
 * @param spec.branch the ticket's own branch, which the worktree must be on
 * @param spec.from the stacked branch the step is made from, when the ticket is stacked
 * @param git runs git in a checkout
 */
export async function reuseWorktree({ repo, clone, path, branch, from }: WorktreeSpec, git: Git): Promise<Prepared> {
  const head = await git(path, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const on = head.trim();
  if (on !== branch && isStepOn(branch, from, on)) return advanceWorktree({ repo, clone, path, branch, from }, git);
  if (on !== branch) throw new Error(`${repo}: ${path} is on ${on}, not ${branch}, so it is not this ticket's earlier run`);
  return { repo, path, base: parseDefaultBranch(await git(clone, ["ls-remote", "--symref", "origin", "HEAD"])) };
}

/**
 * Whether `branch` is the branch of a plan step stacked on `from`, and the worktree is still on `from`, the branch it is made from.
 * @param branch the branch the step would get
 * @param from the stacked branch, when the ticket is stacked
 * @param on the branch the worktree is on now
 */
const isStepOn = (branch: string, from: string | undefined, on: string): from is string => isStepBranch(branch) && on === from;

/**
 * The worktree an earlier step of the ticket left, at `path` on the branch `from`, moved to a new branch `branch` made from the remote's `from` in `clone`, through `git`. A STEP STACKED ON THE STEP BEFORE IT works in the folder that step used, on a branch of its own.
 * REFUSES, changing nothing, when the worktree holds uncommitted work, which the earlier step's worker did not finish, or when `branch` exists in the clone already, since it is earlier work that is not reused. `repo` names the repository in the refusal.
 * @param spec the earlier step's worktree and the branch to move it to
 * @param spec.repo the repository's name, as the refusal names it
 * @param spec.clone the clone the new branch is made in
 * @param spec.path the folder of the earlier step's worktree
 * @param spec.branch the new step's branch
 * @param spec.from the branch the earlier step's worktree is on
 * @param git runs git in a checkout
 */
async function advanceWorktree({ repo, clone, path, branch, from }: AdvanceSpec, git: Git): Promise<Prepared> {
  const status = await git(path, ["status", "--porcelain"]);
  if (status.trim() !== "") throw new Error(`${repo}: ${path} holds uncommitted work on ${from}, so ${branch} is not made from it`);
  await git(clone, ["fetch", "--quiet", "origin", from]);
  const exists = await didSucceed(git(clone, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]));
  if (exists) throw new Error(`${repo}: branch ${branch} already exists in ${clone}; it is earlier work, so it is not reused`);
  await git(path, ["checkout", "--quiet", "-b", branch, `origin/${from}`]);
  const sha = await git(path, ["rev-parse", `origin/${from}`]);
  return { repo, path, base: from, sha: sha.trim() };
}

/**
 * Where a ticket's worktree for one repository goes: `<root>/<ticket>/<repo>`, so one ticket's repositories sit side by side.
 * @param root the folder all worktrees are made under
 * @param ticket the ticket's key
 * @param repository the repository's name
 */
export function worktreePath(root: string, ticket: string, repository: string): string {
  return join(root, ticket, repository);
}

/**
 * Keep a generated file out of the repository: add it to the clone's shared `info/exclude`, unless git already ignores it.
 * @param worktree the checkout the file is generated in
 * @param relative the file's path, relative to the checkout
 * @param options the parts a test may replace
 * @param options.git runs git in a checkout
 * @param options.append adds a line to the exclude file
 */
export async function excludeFromGit(worktree: string, relative: string, { git, append = appendLine }: ExcludeOptions): Promise<void> {
  const ignored = await didSucceed(git(worktree, ["check-ignore", "--quiet", relative]));
  if (ignored) return;
  const commonDirectoryListing = await git(worktree, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const commonDirectory = commonDirectoryListing.trim();
  append(join(commonDirectory, "info", "exclude"), relative);
}

/**
 * Add `line` to an exclude file, on a line of its own, once.
 * @param path the exclude file's path
 * @param line the line to add
 */
function appendLine(path: string, line: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (text.split("\n").includes(line)) return;
  appendFileSync(path, `${text === "" || text.endsWith("\n") ? "" : "\n"}${line}\n`);
}
