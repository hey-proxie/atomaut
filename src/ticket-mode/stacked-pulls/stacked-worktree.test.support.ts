/** Test support: a stacked run's worktree over the in-memory git, made from a blocker's branch the way `ticket:worktree --from` makes it. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { memoryClaimGit } from "../../row-claim/claim-git-memory.test.support.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import type { CommitContent, CommitContext } from "./stack-rebase.types.ts";

export const IDENTITY = ["-c", "user.name=t", "-c", "user.email=t@example.invalid"];

/**
 * The in-memory git (`claim-git.e2e.test.ts` and `claim-git-history.e2e.test.ts` hold it to real git), with a clone, a worker's worktree on the ticket's own
 * branch, made from a blocker's branch the way `ticket:worktree --from` makes it, and `origin`'s side of both. Returns each, and the commit branched at.
 */
export function stackedWorktree() {
  const root = temporaryDirectory("stack-merge-");
  const { memory, clone, origin, sha } = clonedBlocker(root);
  const worktree = join(root, "worktree");
  const run = (cwd: string, ...commandArguments: string[]) => memory.git(cwd, ...commandArguments).trim();
  run(clone, "fetch", "--quiet", "origin");
  run(clone, "worktree", "add", "-q", "-b", "ticket", worktree, "origin/blocker");
  commit({ run, cwd: worktree }, "ticket.txt", { text: "ticket\n", message: "ticket: its work" });
  run(worktree, "push", "-q", "origin", "HEAD:ticket");
  const git: Git = async (cwd, commandArguments) => memory.git(cwd, ...commandArguments);
  return { memory, origin, run, git, clone, worktree, base: { branch: "blocker", sha } };
}

/** A clone under `root` and its `origin`, which holds the blocker's branch with one commit, `sha`. */
function clonedBlocker(root: string) {
  const memory = memoryClaimGit();
  const clone = join(root, "clone");
  memory.clone(clone, { "base.txt": "base\n" });
  const origin = memory.remote(clone);
  const sha = origin.commit("blocker", { "blocker.txt": "one\n" }, { message: "blocker: first" });
  return { memory, clone, origin, sha };
}

export function commit({ run, cwd }: CommitContext, file: string, { text, message }: CommitContent): string {
  writeFileSync(join(cwd, file), text);
  run(cwd, "add", file);
  run(cwd, ...IDENTITY, "commit", "-q", "-m", message);
  return run(cwd, "rev-parse", "HEAD");
}

export type Stacked = ReturnType<typeof stackedWorktree>;

/**
 * The blocker's branch moves: `text` is pushed to its `blocker.txt`. Returns the new head.
 * @param origin the remote
 * @param text the content of `blocker.txt` in the new commit
 */
export const moveBlocker = (origin: Stacked["origin"], text: string) => origin.commit("blocker", { "blocker.txt": text }, { message: "blocker: review fix" });

/** The run's own edit to `blocker.txt`, pushed, and the blocker's edit to the same line after it: a merge of the blocker's branch into the run conflicts. Returns the blocker's head. Takes `run`, `worktree`, `origin`. */
export const conflictingEdits = ({ run, worktree, origin }: Stacked) => {
  commit({ run, cwd: worktree }, "blocker.txt", { text: "ours\n", message: "ticket: edits the blocker's file" });
  run(worktree, "push", "-q", "origin", "HEAD:ticket");
  return moveBlocker(origin, "theirs\n");
};

/** A commit pushed to the run's branch from another clone, after the worktree was made: someone else moving the branch. Its sha. Takes `origin`. */
export const pushFromElsewhere = (origin: Stacked["origin"]): string => origin.commit("ticket", { "other.txt": "elsewhere\n" }, { message: "ticket: pushed from elsewhere" });
