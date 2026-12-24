// @ts-check
import { isStepBranch } from "../board-view/plan-steps.ts";
import { execFile } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import { realLocation } from "../../lib/real-location.ts";

/** `git` run in `cwd`. Every call names its checkout: a `git` that names none asks whichever repository the process is in. */
export type Git = (cwd: string, args: string[]) => Promise<string>;

/**
 * `git` runs asynchronously, because a fetch of a large repository takes seconds and the pool runs inside the board's server, which must keep answering.
 * A command that fails keeps what it printed on the error, as `util.promisify(execFile)` does, since `git merge-tree` exits 1 on a conflict and names the conflicted files on stdout.
 * @param cwd the checkout the command runs in
 * @param args the arguments of the git command
 */
export const defaultGit: Git = (cwd, args) => new Promise((resolve, reject) => {
  execFile("git", args, { cwd, encoding: "utf8", env: sandboxGitEnv() }, (err, stdout, stderr) => (err ? reject(Object.assign(err, { stdout, stderr })) : resolve(stdout)));
});

/**
 * A worktree made or reused: its repository, path and base branch; when it was made from a stacked branch (`from`), the commit it was branched at;
 * and when it was attached to a branch that already existed, how many commits that branch holds and `origin/<base>` does not (`reattached`), how
 * many it lacks of them (`behind`), and the ref a deleted folder's detached HEAD was kept on (`pinned`).
 */
export type Prepared = Readonly<{ repo: string; path: string; base: string; sha?: string; reattached?: number; behind?: number; pinned?: string }>;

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
 * @param git runs git in a checkout; defaultGit unless a test replaces it
 */
export async function addWorktree({ repo, clone, path, branch, from }: { repo: string; clone: string; path: string; branch: string; from?: string },
  git: Git = defaultGit): Promise<Prepared> {
  if (existsSync(path)) throw new Error(`${repo}: ${path} already exists; a run that was cut short left it, so remove it or retry under another name`);
  const base = from ?? parseDefaultBranch(await git(clone, ["ls-remote", "--symref", "origin", "HEAD"]));
  await git(clone, ["fetch", "--quiet", "origin", base]);
  const exists = await git(clone, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).then(() => true, () => false);
  if (exists) return reattachWorktree({ repo, clone, path, branch, base }, git);
  await git(clone, ["worktree", "add", "--quiet", "-b", branch, path, `origin/${base}`]);
  if (from === undefined) return { repo, path, base };
  const sha = (await git(clone, ["rev-parse", `origin/${base}`])).trim();
  return { repo, path, base, sha };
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
async function reattachWorktree({ repo, clone, path, branch, base }: { repo: string; clone: string; path: string; branch: string; base: string }, git: Git): Promise<Prepared> {
  const registered = await registeredWorktrees(clone, git);
  const here = realLocation(path);
  const elsewhere = registered.find((tree) => tree.branch === branch && realLocation(tree.path) !== here);
  if (elsewhere) throw new Error(`${repo}: branch ${branch} is checked out at ${elsewhere.path}, so it is not attached at ${path}`);
  const stale = registered.find((tree) => realLocation(tree.path) === here);
  const pinned = stale === undefined ? undefined : await dropRegistration(clone, stale, git);
  await git(clone, ["worktree", "add", "--quiet", path, branch]);
  const reattached = await countCommits(clone, `origin/${base}..refs/heads/${branch}`, git);
  const behind = await countCommits(clone, `refs/heads/${branch}..origin/${base}`, git);
  return { repo, path, base, reattached, ...(behind > 0 ? { behind } : {}), ...(pinned === undefined ? {} : { pinned }) };
}

/** A worktree a clone has registered: its folder, the commit it is on, and the branch, or none when its HEAD is detached. */
type Registered = Readonly<{ path: string; head: string; branch: string | undefined }>;

/**
 * The worktrees `clone` has registered, read through `git`, whether or not their folders are still there.
 * @param clone the clone whose worktrees are listed
 * @param git runs git in a checkout
 */
async function registeredWorktrees(clone: string, git: Git): Promise<Registered[]> {
  const blocks = (await git(clone, ["worktree", "list", "--porcelain"])).split("\n\n").filter((block) => block.startsWith("worktree "));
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
  return Number((await git(clone, ["rev-list", "--count", range])).trim());
}

/**
 * The remote's default branch, e.g. `develop`, from `ls-remote --symref origin HEAD`. The default branch is asked of the remote, not read off the clone, since a clone's `origin/HEAD` is set when it is cloned and never moves by itself.
 * @param lsRemote the output of `ls-remote --symref origin HEAD`
 */
export function parseDefaultBranch(lsRemote: string): string {
  const match = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(lsRemote);
  if (match === null) throw new Error(`the remote named no default branch: ${JSON.stringify(lsRemote.split("\n")[0])}`);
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
export async function reuseWorktree({ repo, clone, path, branch, from }: { repo: string; clone: string; path: string; branch: string; from?: string }, git: Git = defaultGit): Promise<Prepared> {
  const on = (await git(path, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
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
async function advanceWorktree({ repo, clone, path, branch, from }: { repo: string; clone: string; path: string; branch: string; from: string }, git: Git): Promise<Prepared> {
  if ((await git(path, ["status", "--porcelain"])).trim() !== "") throw new Error(`${repo}: ${path} holds uncommitted work on ${from}, so ${branch} is not made from it`);
  await git(clone, ["fetch", "--quiet", "origin", from]);
  const exists = await git(clone, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).then(() => true, () => false);
  if (exists) throw new Error(`${repo}: branch ${branch} already exists in ${clone}; it is earlier work, so it is not reused`);
  await git(path, ["checkout", "--quiet", "-b", branch, `origin/${from}`]);
  return { repo, path, base: from, sha: (await git(path, ["rev-parse", `origin/${from}`])).trim() };
}

/**
 * Where a ticket's worktree for one repository goes: `<root>/<ticket>/<repo>`, so one ticket's repositories sit side by side.
 * @param root the folder all worktrees are made under
 * @param ticket the ticket's key
 * @param repo the repository's name
 */
export function worktreePath(root: string, ticket: string, repo: string): string {
  return join(root, ticket, repo);
}

/**
 * Keep a generated file out of the repository: add it to the clone's shared `info/exclude`, unless git already ignores it.
 * @param worktree the checkout the file is generated in
 * @param relative the file's path, relative to the checkout
 * @param options the parts a test may replace
 * @param options.git runs git in a checkout
 * @param options.append adds a line to the exclude file
 */
export async function excludeFromGit(worktree: string, relative: string, { git = defaultGit, append = appendLine }: { git?: Git; append?: (path: string, line: string) => void } = {}): Promise<void> {
  const ignored = await git(worktree, ["check-ignore", "--quiet", relative]).then(() => true, () => false);
  if (ignored) return;
  const commonDir = (await git(worktree, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).trim();
  append(join(commonDir, "info", "exclude"), relative);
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
