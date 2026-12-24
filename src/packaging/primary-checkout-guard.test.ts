/**
 * The tests run the real `pre-commit` and `post-checkout` scripts, never a copy of their decisions, since a copy drifts from the original and the real hook governs every commit in the shared checkout.
 * The run and the build are injected, so these tests never make a real network fetch or run a real build.
 * The shared local `main` must move with `origin/main`, or `rev-list main..<branch>` answers from a stale branch in every worktree.
 * The expected calls are owned by `update-primary-argv.ts`, not written here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { writeFileSync, rmSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { withGitSandbox, sandboxGitEnv } from "../lib/git-sandbox.ts";
import type { GitSandbox } from "../lib/git-sandbox.ts";
import { updatePrimary } from "../update-primary.ts";
import { UPDATE_PRIMARY_ARGV } from "./update-primary-argv.ts";
import { HOME_CHECKOUT } from "../project/project-config.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";

const PRE_COMMIT = join(HOME_CHECKOUT, "scripts/git-hooks/pre-commit");
const POST_CHECKOUT = join(HOME_CHECKOUT, "scripts/git-hooks/post-checkout");

type Verdict = { status: number; stderr: string };

/**
 * A marked primary whose one commit is `origin/main`: the arrange each post-checkout test starts from. Returns that commit.
 *
 * @param sandbox the repository to arrange
 */
function markedPrimaryAtMain(sandbox: GitSandbox): string {
  sandbox.commit("init", ["--allow-empty"]);
  markPrimary(sandbox);
  const mainSha = sandbox.run(["rev-parse", "HEAD"]).trim();
  sandbox.run(["update-ref", "refs/remotes/origin/main", mainSha]);
  return mainSha;
}

/**
 * Mark a sandbox as the fleet-driving checkout, the way `npm run primary:mark -- --set` does.
 * The mark is local config (`.git/config`), which a clone cannot acquire: a real `.git` directory is true of every ordinary clone, so it cannot tell the primary apart.
 *
 * @param sandbox the repository to mark
 */
function markPrimary(sandbox: GitSandbox): void {
  sandbox.run(["config", "--local", "a11y.primaryCheckout", "true"]);
}

/**
 * Runs the real `pre-commit` script, unmodified, against a commit staged in `sandbox`. `spawnSync`, not `execFileSync`: the latter discards stderr entirely on a successful run, and the override case needs to assert the reason was printed even when the hook exits 0.
 *
 * @param sandbox the repository to commit in
 * @param env the environment overrides for the hook
 */
function runPreCommit(sandbox: GitSandbox, env: Record<string, string> = {}): Verdict {
  writeFileSync(join(sandbox.dir, "f.txt"), "content\n");
  sandbox.run(["add", "f.txt"]);
  const result = spawnSync("bash", [PRE_COMMIT], {
    cwd: sandbox.dir, encoding: "utf8", env: sandboxGitEnv(env),
  });
  return { status: result.status ?? 1, stderr: result.stderr ?? "" };
}

/**
 * Runs the real `post-checkout` script, unmodified, with git's own three positional arguments, never through `core.hooksPath`: git treats a nonzero exit from this hook as a warning and still reports the checkout as a success, which would hide the hook's own stderr.
 *
 * @param sandbox the repository the checkout happened in
 * @param args the hook's three positional arguments, and any environment overrides
 * @param args.prevHead the HEAD before the checkout
 * @param args.newHead the HEAD after the checkout
 * @param args.isBranchCheckout "1" for a branch checkout, "0" for a file checkout
 * @param args.env the environment overrides for the hook
 */
function runPostCheckout(sandbox: GitSandbox, args: {
  prevHead: string; newHead: string; isBranchCheckout: "0" | "1"; env?: Record<string, string>;
}): Verdict {
  const result = spawnSync("bash", [POST_CHECKOUT, args.prevHead, args.newHead, args.isBranchCheckout], {
    cwd: sandbox.dir, encoding: "utf8", env: sandboxGitEnv(args.env ?? {}),
  });
  return { status: result.status ?? 1, stderr: result.stderr ?? "" };
}

/**
 * `git symbolic-ref --short -q HEAD` exits 1 (quietly) when HEAD is detached — that is success, not a thrown error, so this reads it the way the hook script itself does (`|| true`).
 *
 * @param sandbox the repository to read
 */
function currentBranch(sandbox: GitSandbox): string {
  const result = spawnSync("git", ["symbolic-ref", "--short", "-q", "HEAD"],
    { cwd: sandbox.dir, encoding: "utf8", env: sandboxGitEnv() });
  return (result.stdout ?? "").trim();
}

/**
 * A marked primary with one commit, and a linked worktree off it on `branch`, torn down by the caller.
 *
 * @param sandbox the repository to arrange
 * @param branch the new branch the worktree is on
 */
function markedPrimaryWithWorktree(sandbox: GitSandbox, branch: string): string {
  sandbox.commit("init", ["--allow-empty"]);
  markPrimary(sandbox);
  return addWorktree(sandbox, branch);
}

/**
 * A linked worktree off `sandbox`, on its own branch — torn down by the caller.
 *
 * @param sandbox the repository to branch from
 * @param branch the new branch the worktree is on
 */
function addWorktree(sandbox: GitSandbox, branch: string): string {
  const dir = freshWorktreeDir();
  sandbox.run(["worktree", "add", "-b", branch, dir]);
  return dir;
}

/**
 * A directory for a linked worktree that does not exist yet, because `git worktree add` must create the directory itself.
 */
function freshWorktreeDir(): string {
  const dir = realpathSync(tmpDir("a11y-git-sandbox-wt-"));
  rmSync(dir, { recursive: true, force: true });
  return dir;
}

/**
 * The branch a linked worktree has checked out, read the way the hook script reads it.
 *
 * @param wt the linked worktree to read
 */
function linkedWorktreeBranch(wt: string): string {
  return execFileSync("git", ["symbolic-ref", "--short", "-q", "HEAD"],
    { cwd: wt, encoding: "utf8", env: sandboxGitEnv() }).trim();
}

/**
 * Asserts that the pre-commit hook exits 0 in a linked worktree, then removes the worktree.
 *
 * @param sandbox the primary the worktree belongs to
 * @param wt the linked worktree to commit in
 */
function assertPreCommitIgnoresWorktree(sandbox: GitSandbox, wt: string): void {
  try {
    addFeatureWorktree(sandbox, wt);
    assert.doesNotThrow(() => execFileSync("bash", [PRE_COMMIT], { cwd: wt, encoding: "utf8", env: sandboxGitEnv() }),
      "the hook must exit 0 and never reach the primary-only refusal");
  } finally {
    sandbox.run(["worktree", "remove", "--force", wt]).toString();
  }
}

/**
 * Commits a file in a linked worktree on the `feature` branch, which `git worktree add` creates.
 *
 * @param sandbox the repository the worktree is branched from
 * @param wt the linked worktree to add
 */
function addFeatureWorktree(sandbox: GitSandbox, wt: string): void {
  sandbox.run(["worktree", "add", "-b", "feature", wt]);
  writeFileSync(join(wt, "g.txt"), "content\n");
  execFileSync("git", ["add", "g.txt"], { cwd: wt, env: sandboxGitEnv() });
}

test("pre-commit REFUSES a commit in the primary (marked, and .git is a directory)", () => {
  withGitSandbox((sandbox) => {
    markPrimary(sandbox);
    const result = runPreCommit(sandbox);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /REFUSING.*fleet-driving checkout.*commit in a worktree/i);
  });
});

test("pre-commit ALLOWS the override, and PRINTS the reason rather than swallowing it", () => {
  withGitSandbox((sandbox) => {
    markPrimary(sandbox);
    const result = runPreCommit(sandbox, { A11Y_PRIMARY_COMMIT_REASON: "deliberate test exception" });
    assert.equal(result.status, 0, `expected the override to pass, got: ${result.stderr}`);
    assert.match(result.stderr, /overridden: deliberate test exception/);
  });
});

test("pre-commit does NOT fire in a linked worktree (.git is a file there)", () => {
  withGitSandbox((sandbox) => {
    sandbox.commit("init", ["--allow-empty"]);
    markPrimary(sandbox);
    const wt = freshWorktreeDir();
    assertPreCommitIgnoresWorktree(sandbox, wt);
  });
});

test("post-checkout SELF-CORRECTS a branch landing in the primary, back to detached origin/main", () => {
  withGitSandbox((sandbox) => {
    const mainSha = markedPrimaryAtMain(sandbox);
    sandbox.run(["checkout", "--detach", mainSha]);
    sandbox.run(["checkout", "-b", "stray-branch"]);

    const result = runPostCheckout(sandbox, { prevHead: mainSha, newHead: mainSha, isBranchCheckout: "1" });
    assert.equal(result.status, 1, "a branch left in the primary must be reported as a refusal");
    assert.match(result.stderr, /REFUSING.*only be detached at origin\/main/i);
    assert.match(result.stderr, /stray-branch/);

    assert.equal(currentBranch(sandbox), "", "the hook must have detached HEAD again, not merely complained");
    const headSha = sandbox.run(["rev-parse", "HEAD"]).trim();
    assert.equal(headSha, mainSha, "and it must land exactly back on origin/main, not just anywhere");
  });
});

test("post-checkout SELF-CORRECTS a detach at the wrong commit, back to origin/main", () => {
  withGitSandbox((sandbox) => {
    const mainSha = markedPrimaryAtMain(sandbox);
    sandbox.commit("a second, non-origin commit", ["--allow-empty"]);
    const otherSha = sandbox.run(["rev-parse", "HEAD"]).trim();
    sandbox.run(["checkout", "--detach", otherSha]);

    const result = runPostCheckout(sandbox, { prevHead: mainSha, newHead: otherSha, isBranchCheckout: "1" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /not origin\/main/i);
    assert.equal(sandbox.run(["rev-parse", "HEAD"]).trim(), mainSha);
  });
});

test("post-checkout is SILENT when already detached at origin/main — the correct resting state", () => {
  withGitSandbox((sandbox) => {
    const mainSha = markedPrimaryAtMain(sandbox);
    sandbox.run(["checkout", "--detach", mainSha]);

    const result = runPostCheckout(sandbox, { prevHead: mainSha, newHead: mainSha, isBranchCheckout: "1" });
    assert.equal(result.status, 0, `expected silence, got: ${result.stderr}`);
    assert.equal(result.stderr, "");
  });
});

test("post-checkout ALLOWS the override, and PRINTS the reason rather than correcting silently", () => {
  withGitSandbox((sandbox) => {
    const mainSha = markedPrimaryAtMain(sandbox);
    sandbox.run(["checkout", "--detach", mainSha]);
    sandbox.run(["checkout", "-b", "deliberate-branch"]);

    const result = runPostCheckout(sandbox, { prevHead: mainSha, newHead: mainSha, isBranchCheckout: "1",
      env: { A11Y_PRIMARY_CHECKOUT_REASON: "deliberate test exception" } });
    assert.equal(result.status, 0, `expected the override to pass, got: ${result.stderr}`);
    assert.match(result.stderr, /overridden: deliberate test exception/);
    assert.equal(sandbox.run(["symbolic-ref", "--short", "-q", "HEAD"]).trim(), "deliberate-branch",
      "the override must leave the checkout exactly as it landed, not correct it anyway");
  });
});

test("post-checkout ignores a FILE-level checkout — flag 0 never moves HEAD and is not its business", () => {
  withGitSandbox((sandbox) => {
    const mainSha = markedPrimaryAtMain(sandbox);
    sandbox.run(["checkout", "-b", "some-branch"]);
    const result = runPostCheckout(sandbox, { prevHead: mainSha, newHead: mainSha, isBranchCheckout: "0" });
    assert.equal(result.status, 0, `expected silence on a file checkout, got: ${result.stderr}`);
    assert.equal(sandbox.run(["symbolic-ref", "--short", "-q", "HEAD"]).trim(), "some-branch",
      "a file-level checkout must not trigger a correction at all");
  });
});

test("post-checkout does NOT fire in a linked worktree (.git is a file there)", () => {
  withGitSandbox((sandbox) => {
    const mainSha = markedPrimaryAtMain(sandbox);
    const wt = addWorktree(sandbox, "wt-branch");
    try {
      execFileSync("bash", [POST_CHECKOUT, mainSha, mainSha, "1"],
        { cwd: wt, encoding: "utf8", env: sandboxGitEnv() });
      assert.equal(linkedWorktreeBranch(wt), "wt-branch");
    } finally {
      sandbox.run(["worktree", "remove", "--force", wt]);
    }
  });
});

test("post-checkout is silent before any fetch has ever populated origin/main", () => {
  withGitSandbox((sandbox) => {
    sandbox.commit("init", ["--allow-empty"]);
    markPrimary(sandbox);
    const sha = sandbox.run(["rev-parse", "HEAD"]).trim();
    sandbox.run(["checkout", "-b", "no-origin-yet"]);
    const result = runPostCheckout(sandbox, { prevHead: sha, newHead: sha, isBranchCheckout: "1" });
    assert.equal(result.status, 0, `nothing to enforce against yet; expected silence, got: ${result.stderr}`);
  });
});

test("updatePrimary refuses outside the primary (a linked worktree)", () => {
  withGitSandbox((sandbox) => {
    const wt = markedPrimaryWithWorktree(sandbox, "feature");
    try {
      assert.throws(() => updatePrimary(wt), /not the primary checkout/);
    } finally {
      sandbox.run(["worktree", "remove", "--force", wt]);
    }
  });
});

test("updatePrimary in the primary calls fetch, then checkout --detach origin/main, then moves the "
  + "shared local `main` -- and nothing else", () => {
  withGitSandbox((sandbox) => {
    const calls: string[][] = [];
    const run = (args: string[]) => { calls.push(args); return "abc123\n"; };
    const sha = updatePrimary(sandbox.dir, { run: run, runAt: () => {} });
    assert.equal(sha, "abc123");
    assert.deepEqual(calls, UPDATE_PRIMARY_ARGV.map((argv) => [...argv]),
      "fetch, read HEAD, detach at origin/main, read the result, then ask where the shared `main` is -- "
      + "nothing else (HEAD did not move, so no lockfile diff is asked)");
  });
});

test("neither hook fires in an UNMARKED clone — the lab's exact shape, and #198", () => {
  withGitSandbox((sandbox) => {
    sandbox.commit("init", ["--allow-empty"]);
    const commit = runPreCommit(sandbox);
    assert.equal(commit.status, 0,
      `an unmarked clone must be free to commit; the lab and every colleague's checkout is one. ${commit.stderr}`);
    sandbox.commit("second", ["--allow-empty"]);
    const head = sandbox.run(["rev-parse", "HEAD"]).trim();
    const before = sandbox.run(["rev-parse", "HEAD~1"]).trim();
    const checkout = runPostCheckout(sandbox, { prevHead: before, newHead: head, isBranchCheckout: "1" });
    assert.equal(checkout.status, 0,
      `an unmarked clone must be free to detach at any ref; that is how every lab job runs. ${checkout.stderr}`);
  });
});
