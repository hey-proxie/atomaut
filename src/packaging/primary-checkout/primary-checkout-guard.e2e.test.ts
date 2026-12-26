// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the real git hooks over throwaway git repositories in temporary directories; nothing reaches GitHub
/**
 * The tests run the real `pre-commit` and `post-checkout` scripts, never a copy of their decisions, since a copy drifts from the original and the real hook governs every commit in the shared checkout.
 * The repository and its two linked worktrees are built with git once, and each case gets a copy of them.
 * The calls `updatePrimary` makes are decided in `primary-checkout-guard.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { copiedRepository } from "../../lib/test-runs/copied-repository-fixture.ts";
import { updatePrimary } from "../../update-primary-program.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import type { PostCheckoutArguments, Verdict } from "./primary-checkout-guard.e2e.types.ts";

const PRE_COMMIT = join(HOME_CHECKOUT, "scripts/git-hooks/pre-commit");
const POST_CHECKOUT = join(HOME_CHECKOUT, "scripts/git-hooks/post-checkout");

/**
 * A marked primary whose one commit is `origin/main`, detached there, with `f.txt` staged; a linked worktree on `feature` with `g.txt` staged, and one on `wt-branch`.
 * The mark is local config (`.git/config`), the way `npm run primary:mark -- --set` makes it, which a clone cannot acquire: a real `.git` directory is true of every ordinary clone, so it cannot tell the primary apart.
 */
const markedPrimary = copiedRepository("primary-guard-", (base) => {
  const directory = join(base, "primary");
  fixtureGit(base, "init", "-q", "-b", "main", directory);
  fixtureGit(directory, "commit", "-q", "--allow-empty", "-m", "init");
  fixtureGit(directory, "config", "--local", "a11y.primaryCheckout", "true");
  fixtureGit(directory, "update-ref", "refs/remotes/origin/main", "HEAD");
  const mainSha = fixtureGit(directory, "rev-parse", "HEAD").trim();
  fixtureGit(directory, "checkout", "-q", "--detach", mainSha);
  const feature = addWorktree(directory, join(base, "feature"), "feature");
  const bare = addWorktree(directory, join(base, "wt-branch"), "wt-branch");
  stageFile(feature, "g.txt");
  stageFile(directory, "f.txt");
  return { directory, mainSha, feature, bare };
});

/**
 * A linked worktree of `primary` at `directory`, on its own new branch.
 *
 * @param primary the repository to branch from
 * @param directory where the worktree goes
 * @param branch the new branch the worktree is on
 */
function addWorktree(primary: string, directory: string, branch: string): string {
  fixtureGit(primary, "worktree", "add", "-q", "-b", branch, directory);
  return directory;
}

/**
 * Writes a file named `name` in the checkout at `directory` and stages it.
 *
 * @param directory the checkout
 * @param name the file's name
 */
function stageFile(directory: string, name: string): void {
  writeFileSync(join(directory, name), "content\n");
  fixtureGit(directory, "add", name);
}

/**
 * Runs the real `pre-commit` script, unmodified, against what is staged in `cwd`. `spawnSync`, not `execFileSync`: the latter discards stderr entirely on a successful run, and the override case needs to assert the reason was printed even when the hook exits 0.
 *
 * @param cwd the checkout to commit in
 * @param environment the environment overrides for the hook
 */
function runPreCommit(cwd: string, environment: Record<string, string> = {}): Verdict {
  const result = spawnSync("bash", [PRE_COMMIT], { cwd, encoding: "utf8", env: sandboxGitEnvironment(environment) });
  return { status: result.status ?? 1, stderr: result.stderr ?? "" };
}

/**
 * Runs the real `post-checkout` script, unmodified, with git's own three positional arguments, never through `core.hooksPath`: git treats a nonzero exit from this hook as a warning and still reports the checkout as a success, which would hide the hook's own stderr.
 *
 * @param cwd the checkout the checkout happened in
 * @param hookArguments the hook's three positional arguments, and any environment overrides
 * @param hookArguments.prevHead the HEAD before the checkout
 * @param hookArguments.newHead the HEAD after the checkout
 * @param hookArguments.isBranchCheckout "1" for a branch checkout, "0" for a file checkout
 * @param hookArguments.env the environment overrides for the hook
 */
function runPostCheckout(cwd: string, hookArguments: PostCheckoutArguments): Verdict {
  const result = spawnSync("bash", [POST_CHECKOUT, hookArguments.prevHead, hookArguments.newHead, hookArguments.isBranchCheckout], {
    cwd, encoding: "utf8", env: sandboxGitEnvironment(hookArguments.env ?? {}),
  });
  return { status: result.status ?? 1, stderr: result.stderr ?? "" };
}

/**
 * `git symbolic-ref --short -q HEAD` exits 1 (quietly) when HEAD is detached — that is success, not a thrown error, so this reads it the way the hook script itself does (`|| true`).
 *
 * @param cwd the checkout to read
 */
function currentBranch(cwd: string): string {
  const result = spawnSync("git", ["symbolic-ref", "--short", "-q", "HEAD"],
    { cwd, encoding: "utf8", env: sandboxGitEnvironment() });
  return (result.stdout ?? "").trim();
}

/**
 * The commit checked out at `cwd`.
 *
 * @param cwd the checkout to read
 */
const headOf = (cwd: string): string => fixtureGit(cwd, "rev-parse", "HEAD").trim();

test("pre-commit REFUSES a commit in the primary (marked, and .git is a directory)", () => {
  const result = runPreCommit(markedPrimary().directory);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /REFUSING.*fleet-driving checkout.*commit in a worktree/i);
});

test("pre-commit ALLOWS the override, and PRINTS the reason rather than swallowing it", () => {
  const result = runPreCommit(markedPrimary().directory, { A11Y_PRIMARY_COMMIT_REASON: "deliberate test exception" });
  assert.equal(result.status, 0, `expected the override to pass, got: ${result.stderr}`);
  assert.match(result.stderr, /overridden: deliberate test exception/);
});

test("pre-commit does NOT fire in a linked worktree (.git is a file there)", () => {
  const { feature } = markedPrimary();
  assert.doesNotThrow(() => execFileSync("bash", [PRE_COMMIT], { cwd: feature, encoding: "utf8", env: sandboxGitEnvironment() }),
    "the hook must exit 0 and never reach the primary-only refusal");
});

test("post-checkout SELF-CORRECTS a branch landing in the primary, back to detached origin/main", () => {
  const { directory, mainSha } = markedPrimary();
  fixtureGit(directory, "checkout", "-q", "-b", "stray-branch");

  const result = runPostCheckout(directory, { prevHead: mainSha, newHead: mainSha, isBranchCheckout: "1" });
  assert.equal(result.status, 1, "a branch left in the primary must be reported as a refusal");
  assert.match(result.stderr, /REFUSING.*only be detached at origin\/main/i);
  assert.match(result.stderr, /stray-branch/);

  assert.equal(currentBranch(directory), "", "the hook must have detached HEAD again, not merely complained");
  assert.equal(headOf(directory), mainSha, "and it must land exactly back on origin/main, not just anywhere");
});

test("post-checkout SELF-CORRECTS a detach at the wrong commit, back to origin/main", () => {
  const { directory, mainSha } = markedPrimary();
  fixtureGit(directory, "commit", "-q", "--allow-empty", "-m", "a second, non-origin commit");
  const otherSha = headOf(directory);
  fixtureGit(directory, "checkout", "-q", "--detach", otherSha);

  const result = runPostCheckout(directory, { prevHead: mainSha, newHead: otherSha, isBranchCheckout: "1" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /not origin\/main/i);
  assert.equal(headOf(directory), mainSha);
});

test("post-checkout is SILENT when already detached at origin/main — the correct resting state", () => {
  const { directory, mainSha } = markedPrimary();
  const result = runPostCheckout(directory, { prevHead: mainSha, newHead: mainSha, isBranchCheckout: "1" });
  assert.equal(result.status, 0, `expected silence, got: ${result.stderr}`);
  assert.equal(result.stderr, "");
});

test("post-checkout ALLOWS the override, and PRINTS the reason rather than correcting silently", () => {
  const { directory, mainSha } = markedPrimary();
  fixtureGit(directory, "checkout", "-q", "-b", "deliberate-branch");

  const result = runPostCheckout(directory, { prevHead: mainSha, newHead: mainSha, isBranchCheckout: "1",
    env: { A11Y_PRIMARY_CHECKOUT_REASON: "deliberate test exception" } });
  assert.equal(result.status, 0, `expected the override to pass, got: ${result.stderr}`);
  assert.match(result.stderr, /overridden: deliberate test exception/);
  assert.equal(currentBranch(directory), "deliberate-branch",
    "the override must leave the checkout exactly as it landed, not correct it anyway");
});

test("post-checkout ignores a FILE-level checkout — flag 0 never moves HEAD and is not its business", () => {
  const { directory, mainSha } = markedPrimary();
  fixtureGit(directory, "checkout", "-q", "-b", "some-branch");
  const result = runPostCheckout(directory, { prevHead: mainSha, newHead: mainSha, isBranchCheckout: "0" });
  assert.equal(result.status, 0, `expected silence on a file checkout, got: ${result.stderr}`);
  assert.equal(currentBranch(directory), "some-branch", "a file-level checkout must not trigger a correction at all");
});

test("post-checkout does NOT fire in a linked worktree (.git is a file there)", () => {
  const { bare, mainSha } = markedPrimary();
  execFileSync("bash", [POST_CHECKOUT, mainSha, mainSha, "1"], { cwd: bare, encoding: "utf8", env: sandboxGitEnvironment() });
  assert.equal(currentBranch(bare), "wt-branch");
});

test("post-checkout is silent before any fetch has ever populated origin/main", () => {
  const { directory, mainSha } = markedPrimary();
  fixtureGit(directory, "update-ref", "-d", "refs/remotes/origin/main");
  fixtureGit(directory, "checkout", "-q", "-b", "no-origin-yet");
  const result = runPostCheckout(directory, { prevHead: mainSha, newHead: mainSha, isBranchCheckout: "1" });
  assert.equal(result.status, 0, `nothing to enforce against yet; expected silence, got: ${result.stderr}`);
});

test("updatePrimary refuses outside the primary (a linked worktree)", () => {
  assert.throws(() => updatePrimary(markedPrimary().feature), /not the primary checkout/);
});

test("neither hook fires in an UNMARKED clone — the lab's exact shape, and #198", () => {
  const { directory, mainSha } = markedPrimary();
  fixtureGit(directory, "config", "--local", "--unset", "a11y.primaryCheckout");
  const commit = runPreCommit(directory);
  assert.equal(commit.status, 0,
    `an unmarked clone must be free to commit; the lab and every colleague's checkout is one. ${commit.stderr}`);
  fixtureGit(directory, "commit", "-q", "--allow-empty", "-m", "second");
  const checkout = runPostCheckout(directory, { prevHead: mainSha, newHead: headOf(directory), isBranchCheckout: "1" });
  assert.equal(checkout.status, 0,
    `an unmarked clone must be free to detach at any ref; that is how every lab job runs. ${checkout.stderr}`);
});
