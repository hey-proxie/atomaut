/** THE CARRY: a detached worktree at the branch's tip merges `origin/main` and pushes the result back. Relative imports only, as `../carry-branch.ts` says. */
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { CarryBranchDependencies, CarryResult, DetachedCarry } from "../carry-branch.types.ts";
import { stampWorktree } from "../worktree-owner-program.ts";
import { recordRemoval } from "../worktree-removal-log.ts";
import { defaultRun } from "./command-run.ts";
import { errorMessage } from "./error-message.ts";
import { removeCarryScratch } from "./scratch-removal.ts";

/**
 * Opens a DETACHED worktree at `origin/<branch>`'s current tip, never the branch name itself, so it cannot collide with a worktree that already has that branch checked out. It merges `origin/main` into it and pushes the result straight back to `refs/heads/<branch>`.
 *
 * It reads the diffstat as well as the exit code, since a merge can exit clean while dropping another side's files. The diffstat is computed between the branch's own pre-merge tip and the merged result, so it names exactly what `origin/main` contributed.
 *
 * Never `--force` or `--force-with-lease`, anywhere in this function: a plain push is git's own compare-and-swap on the remote ref, so a push that lands first wins, and `carried: false` reports that refusal rather than reaching past it.
 *
 * The tree is stamped at once, since the cleanup is best-effort and an unstamped tree is an unowned one. A failed stamp is reported and never fatal, since the stamp is advisory by design.
 *
 * Identity is set per command, never by `git config`, since a config write lands wherever `GIT_DIR` resolves.
 *
 * @param repositoryRoot a real checkout of this repository to run `git worktree add` from
 * @param branch the bare branch name, e.g. "agent/pre-push-delete-583", with no `origin/` prefix
 * @param deps the injected dependencies, all optional
 * @param deps.run the command runner, `defaultRun` by default
 * @param deps.workDir an existing directory to use instead of a fresh temp one, which is then not cleaned up, for tests that inspect the carrying worktree
 * @param deps.stamp the worktree stamper
 * @param deps.record the removal log's writer, a seam so a test can read the line
 */
export function carryBranch(repositoryRoot: string, branch: string, { run = defaultRun, workDir, stamp = stampWorktree, record = recordRemoval }: CarryBranchDependencies = {}): CarryResult {
  const directory = workDir ?? makeScratchDirectory();
  try {
    return carryInDetached({ repositoryRoot, branch, directory, run, stamp });
  } finally {
    if (!workDir) removeCarryScratch(directory, repositoryRoot, { run, record });
  }
}

/** A fresh, real temp directory of this call's own making. */
function makeScratchDirectory(): string {
  const parent = join(tmpdir(), "carry-branch-");
  return realpathSync(mkdtempSync(parent));
}

function carryInDetached(carry: DetachedCarry): CarryResult {
  const prepared = prepareDetached(carry);
  if (prepared !== null) return { carried: false, reason: prepared };
  const { run, directory } = carry;
  const beforeTip = run("git", ["rev-parse", "HEAD"], { cwd: directory }).trim();
  const merged = mergeMain(carry);
  if (merged !== null) return { carried: false, reason: merged };
  const diffstat = run("git", ["diff", "--stat", `${beforeTip}..HEAD`], { cwd: directory });
  const pushed = pushCarried(carry);
  if (pushed !== null) return { carried: false, diffstat, reason: pushed };
  return { carried: true, diffstat };
}

function prepareDetached(carry: DetachedCarry): string | null {
  const added = addDetachedWorktree(carry);
  if (added !== null) return added;
  stampDetached(carry);
  return fetchMain(carry);
}

function addDetachedWorktree(carry: DetachedCarry): string | null {
  const { run, repositoryRoot, branch, directory } = carry;
  try {
    run("git", ["worktree", "add", "--detach", directory, `origin/${branch}`], { cwd: repositoryRoot });
    return null;
  } catch (error) {
    return `could not open a detached checkout of origin/${branch} -- ${errorMessage(error)}`;
  }
}

function stampDetached(carry: DetachedCarry): void {
  const { stamp, directory } = carry;
  try {
    stamp(directory, process.env.A11Y_SESSION ?? "row-carry");
  } catch (error) {
    process.stderr.write(`carry-branch: could not stamp ${directory} -- ${errorMessage(error)}\n`);
  }
}

function fetchMain(carry: DetachedCarry): string | null {
  const { run, directory } = carry;
  try {
    run("git", ["fetch", "origin", "main"], { cwd: directory });
    return null;
  } catch (error) {
    return `could not fetch origin/main -- ${errorMessage(error)}`;
  }
}

function mergeMain(carry: DetachedCarry): string | null {
  const { run, directory } = carry;
  try {
    run("git", ["-c", "user.name=row-carry", "-c", "user.email=row-carry@agent-org.invalid",
      "merge", "origin/main", "--no-edit"], { cwd: directory });
    return null;
  } catch (error) {
    return `merge failed -- ${errorMessage(error)}`;
  }
}

function pushCarried(carry: DetachedCarry): string | null {
  const { run, directory, branch } = carry;
  try {
    run("git", ["push", "origin", `HEAD:refs/heads/${branch}`], { cwd: directory });
    return null;
  } catch (error) {
    return `push refused -- this is the ref-lock working as intended: the branch moved under this `
      + `carry, so the owner's own push (or another carry) won the race. Read it, never force past `
      + `it. ${errorMessage(error)}`;
  }
}
