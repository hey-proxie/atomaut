/** A stacked run of NBF-2 on its blocker's branch, over repositories on disk or kept in memory. */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../../../../lib/temporary-fixture.ts";
import { copiedRepository } from "../../../../lib/test-runs/copied-repository-fixture.ts";
import { stackBaseFile, writeStackBase } from "../../../stacked-pulls/stack-rebase/stack-base-file.ts";
import { worktreePath } from "../../../worktree-ready/worktree.ts";
import { gitIn } from "../real-git.test.support.ts";
import { identity, setup } from "../run-setup-fixture.test.support.ts";
import { stackedRepositoryStandIn } from "../stacked-repository-stand-in.test.support.ts";
import type { CommitGiven, CopiedRepository, GitWrap } from "./stacked-repositories.test.support.types.ts";

/**
 * Commit `text` to `file` in `cwd` as the test's committer, and return the new head.
 * @param cwd the folder of the repository to commit in
 * @param given the file to write, its text and the commit message
 * @param given.file the file to write, relative to `cwd`
 * @param given.text what the file holds after the commit
 * @param given.message the commit message
 */
const commitTo = (cwd: string, given: CommitGiven) => {
  const { file, text, message } = given;
  writeFileSync(join(cwd, file), text);
  gitIn(cwd, ["add", file]);
  gitIn(cwd, [...identity, "commit", "-q", "-m", message]);
  return gitIn(cwd, ["rev-parse", "HEAD"]);
};

const BLOCKER = { key: "NBF-1", state: "started", status: "In Progress", branch: "nbf-1-fit", pulls: {} };
export const PULL = { repo: "nbl-ui-netbox", url: "https://github.com/x/nbl-ui-netbox/pull/2" };
/** NBF-2 ended ready for review with its pull request open, which the board resumes on a conflict: a state a stacked run's sweep merges in. */
export const FINISHED_WATCHED = { phase: "finished", outcome: { kind: "ready-pr", prs: [PULL] }, workspace: undefined, finishedAt: 1 };

/**
 * A stacked run of NBF-2 on its blocker's branch, over repositories kept in memory, which starts no program.
 * @param around wraps the stand-in's `git`, to act as the pool asks it something
 */
export function stackedRunOverStandIn(around: GitWrap = (git) => git) {
  const repository = stackedRepositoryStandIn();
  const folder = temporaryDirectory("ticket-pool-stack-");
  const [clone, worktreeRoot] = [join(folder, "clone"), join(folder, "tickets")];
  const worktree = worktreePath(worktreeRoot, "NBF-2", "nbl-ui-netbox");
  for (const path of [clone, worktree]) mkdirSync(path, { recursive: true });
  const made = setup({ max: 3, keys: ["NBF-2"], tickets: { worktreeRoot }, clones: { "nbl-ui-netbox": clone }, git: around(repository.git) });
  writeStackBase(stackBaseFile(made.settings, "NBF-2"), { repo: "nbl-ui-netbox", branch: "nbf-1-fit", sha: repository.branchedAt });
  return { ...made, repo: repository, clone, worktree, branchedAt: repository.branchedAt, setRun: stackedSetRun(made), moveBlocker: repository.moveBlocker };
}

/** The repositories of {@link stackedRun}, built once per file: the origin, the clone with both branches pushed, and NBF-2's worktree. */
export const stackedRepository = copiedRepository("ticket-pool-stack-", (root) => {
  const { clone } = originAndCloneIn(root);
  const branchedAt = blockerBranch(clone);
  const worktreeRoot = join(root, "tickets");
  return { clone, branchedAt, worktreeRoot, worktree: stackWorktree(clone, worktreeRoot) };
});

function blockerBranch(clone: string) {
  gitIn(clone, ["checkout", "-q", "-b", "nbf-1-fit"]);
  commitTo(clone, { file: "blocker.txt", text: "one\n", message: "blocker: first" });
  gitIn(clone, ["push", "-q", "origin", "nbf-1-fit"]);
  return gitIn(clone, ["rev-parse", "HEAD"]);
}

function stackWorktree(clone: string, worktreeRoot: string) {
  const worktree = worktreePath(worktreeRoot, "NBF-2", "nbl-ui-netbox");
  gitIn(clone, ["worktree", "add", "-q", "-b", "nbf-2", worktree, "origin/nbf-1-fit"]);
  commitTo(worktree, { file: "ticket.txt", text: "ours\n", message: "ticket: its work" });
  gitIn(worktree, ["push", "-q", "origin", "HEAD:nbf-2"]);
  return worktree;
}

function stackedSetRun(made: ReturnType<typeof setup>) {
  return (fields: Record<string, unknown>) => made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => (entry.ticket.key === "NBF-2"
    ? { ...entry, blockers: [BLOCKER], ...fields } : entry)) });
}

export function moveBlockerOn(clone: string) {
  return (file: string, text: string) => {
    const head = commitTo(clone, { file: file, text: text, message: `blocker: ${file}` });
    gitIn(clone, ["push", "-q", "origin", "nbf-1-fit"]);
    return head;
  };
}

/**
 * A bare `origin` with `main` pushed, and a clone of it: the real repositories a stacked run is rebased in. Built once per file, and a copy for each call.
 * Its argument is the prefix of the folder the copy is made in.
 */
export const originAndClone: CopiedRepository = copiedRepository("ticket-pool-origin-", originAndCloneIn);

function originAndCloneIn(root: string) {
  const origin = join(root, "origin.git");
  const clone = join(root, "nbl-ui-netbox");
  gitIn(root, ["init", "-q", "--bare", "-b", "main", origin]);
  gitIn(root, ["clone", "-q", origin, clone]);
  gitIn(clone, [...identity, "commit", "-q", "--allow-empty", "-m", "main"]);
  gitIn(clone, ["push", "-q", "origin", "HEAD:main"]);
  return { root, origin, clone };
}
