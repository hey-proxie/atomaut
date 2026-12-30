/** The fast-forward of the local `main` branch, which every worktree of the primary resolves. */

import type { GitRunner } from "../update-primary.types.ts";

/**
 * FAST-FORWARD THE LOCAL `main` BRANCH TOO, because every worktree shares it and this is the only
 * command that moves anything.
 *
 * The primary is DETACHED at `origin/main`, deliberately -- that is what makes it read-only except
 * fast-forward. But `main` is a branch in the same `.git`, checked out nowhere, and nothing has ever
 * moved it. Measured 2026-09-09: it sat at `11d77ade` from 07 Sep while `origin/main` was `cb9dfbce` --
 * 1405 commits behind -- and all 76 worktrees resolve that one ref.
 *
 * SO A RANGE AGAINST BARE `main` ANSWERS A TWO-DAY-OLD QUESTION, and the answer looks exactly like an
 * answer. `git rev-list --count main..<branch>` reported 502 where `origin/main..<branch>` reported 1,
 * and a session used that to call a one-commit `wip` branch an old divergent rewrite -- the opposite
 * decision from the true one. A ref is a value read at a time, and `main` does not say when.
 *
 * FAST-FORWARD ONLY, VIA `update-ref` WITH THE EXPECTED OLD VALUE. `main` must be an ancestor of
 * `origin/main` or this leaves it alone and says so: a local `main` carrying commits `origin` lacks is
 * somebody's unpushed work, and this script's contract is that it destroys nothing. Passing the old
 * value makes the write refuse rather than race if another session moves the ref first.
 *
 * NOT `git branch -f`, which would move a diverged branch without complaint -- the one thing this must
 * not do.
 *
 * A missing local `main` is left alone: creating one is not this command's job.
 * @param run runs a git command and returns its output
 * @param sha the commit `origin/main` is at
 */
export function moveLocalMain(run: GitRunner, sha: string) {
  const before = localMainOrNull(run);
  if (before === null || before === sha || !warnUnlessMainIsAncestor(run, sha)) return;
  run(["update-ref", "refs/heads/main", sha, before]);
}

function localMainOrNull(run: GitRunner): string | null {
  try {
    return run(["rev-parse", "refs/heads/main"]).trim();
  } catch {
    return null;
  }
}

function warnUnlessMainIsAncestor(run: GitRunner, sha: string): boolean {
  try {
    run(["merge-base", "--is-ancestor", "refs/heads/main", sha]);
    return true;
  } catch {
    process.stderr.write("local `main` is NOT an ancestor of origin/main -- it carries commits origin "
      + "does not have, so it is somebody's unpushed work and this command will not move it. Ranges "
      + "against bare `main` in any worktree answer a different question until that is resolved; use "
      + "`origin/main`.\n");
    return false;
  }
}
