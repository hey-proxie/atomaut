// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- temporary git repositories and the summary script; nothing reaches the network or `gh`
/** #744, #775: the summary's command as it is run, and what git itself does with `origin/main` in the two ways a re-check can pin a tree. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { testEach } from "../lib/test-each.ts";
import { sandboxGitEnvironment } from "../lib/git-env.ts";
import { copiedRepository } from "../lib/copied-repository-fixture.ts";

/** The tool's own script, which sits beside this file, not the project's copy of it. */
const CLI = fileURLToPath(new URL("../queue/parent-recheck-summary.ts", import.meta.url));

/**
 * A realistic node:test TAP log shape: a failure near the top, buried among thousands of later passing subtests, then the real TAP summary at the end.
 */
function tapLogWithEarlyFailure(): string {
  const lines = ["TAP version 13", "# Subtest: some suite"];
  lines.push("not ok 7 - the summary states WHEN it was written, and that time is within 60 minutes of the render");
  lines.push("  ---");
  lines.push("  error: |-");
  lines.push("    expected 'stale' to equal 'fresh'");
  lines.push("  ...");
  for (let i = 8; i <= 4182; i++) lines.push(`ok ${i} - some passing subtest ${i}`);
  lines.push("# tests 4182");
  lines.push("# pass 4181");
  lines.push("# fail 1");
  return lines.join("\n");
}

function inTempRoot(prefix: string, scene: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), prefix));
  try {
    scene(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function withTempLog(content: string, fn: (path: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "parent-recheck-summary-"));
  const logPath = writeTempLog(dir, content);
  try {
    fn(logPath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeTempLog(dir: string, content: string): string {
  const logPath = join(dir, "parent-test.log");
  writeFileSync(logPath, content);
  return logPath;
}

testEach("CLI: a real failing log prints the not-ok lines, the fail count, and RECHECK_RESULT=fail", [
  {
    name: "a real failing log",
    content: tapLogWithEarlyFailure(),
    says: [/^# fail 1$/m, /not ok 7 - the summary states WHEN it was written/, /^RECHECK_RESULT=fail$/m],
    notSays: [],
  },
  {
    name: "an undeterminable log prints UNKNOWN and RECHECK_RESULT=unknown, never RECHECK_RESULT=fail",
    content: "a crash with no TAP shape at all\n",
    says: [/^UNKNOWN:/m, /^RECHECK_RESULT=unknown$/m],
    notSays: [/RECHECK_RESULT=fail/],
  },
], (testCase) => {
  withTempLog(testCase.content, (logPath) => {
    const out = execFileSync("node", [realpathSync(CLI), logPath],
      { encoding: "utf8" });
    for (const re of testCase.says) assert.match(out, re);
    for (const re of testCase.notSays) assert.doesNotMatch(out, re);
  });
});

/** The fixture, built once and handed to each test as a copy. */
const originMove = copiedRepository("parent-recheck-origin-move-", buildOriginMoveFixture);

/**
 * The three-commit shape the origin-move tests need: BEFORE (the commit a re-check pins at), the push under investigation, and main moving on again (anything landing between the trunk-guard run and the re-check).
 * A linked worktree pins its tree but shares refs, including `origin/main`, with the checkout that made it, so a test reading `origin/main` from one can fail on a tree the push never touched.
 * Returns the real repo paths and shas so each test can drive its own re-check mechanism against them.
 * @param root the directory the origin repository and the checkout are made in
 */
function buildOriginMoveFixture(root: string) {
  const origin = join(root, "origin.git");
  const primary = join(root, "primary");
  execFileSync("git", ["init", "--quiet", "--bare", origin], { env: sandboxGitEnvironment() });
  execFileSync("git", ["clone", "--quiet", origin, primary], { env: sandboxGitEnvironment() });
  git(primary, ["symbolic-ref", "HEAD", "refs/heads/main"]);
  const commit = (path: string, content: string, message: string) => {
    writeFileSync(join(primary, path), content);
    git(primary, ["add", path]);
    git(primary, ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", message]);
  };

  commit("a.txt", "1\n", "BEFORE");
  git(primary, ["push", "-q", "-u", "origin", "main"]);
  const before = git(primary, ["rev-parse", "HEAD"]).trim();

  commit("a.txt", "2\n", "the push under investigation");
  git(primary, ["push", "-q", "origin", "main"]);

  commit("a.txt", "3\n", "main moved on, unrelated to the push under investigation");
  git(primary, ["push", "-q", "origin", "main"]);
  const currentOriginMain = git(primary, ["rev-parse", "origin/main"]).trim();

  return { origin, primary, before, currentOriginMain };
}

function git(cwd: string, args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", env: sandboxGitEnvironment() });
}

test("#744 HYPOTHESIS, REPRODUCED: a worktree pinned at an OLD commit still sees origin/main AS IT IS NOW, "
  + "not as it was when that commit was tested -- so a test reading origin/main directly can fail on a "
  + "tree the push under test never touched", () => inTempRoot("parent-recheck-origin-move-", (root) => {
  const { primary, before, currentOriginMain } = originMove();
  const parentWorktree = join(root, "parent");

  git(primary, ["worktree", "add", "--detach", parentWorktree, before]);
  const parentHead = git(parentWorktree, ["rev-parse", "HEAD"]).trim();
  assert.equal(parentHead, before, "the worktree's own tree is genuinely pinned at BEFORE");

  const originMainFromParentWorktree = git(parentWorktree, ["rev-parse", "origin/main"]).trim();
  assert.equal(originMainFromParentWorktree, currentOriginMain,
    "origin/main read from inside the pinned parent worktree must be the CURRENT tip, confirming the "
    + "worktree pins the tree and pins nothing else");
  assert.notEqual(originMainFromParentWorktree, before,
    "and that current tip must differ from the commit the worktree is itself pinned at -- otherwise this "
    + "fixture proves nothing");

  assert.notEqual(git(parentWorktree, ["rev-parse", "HEAD"]).trim(),
    git(parentWorktree, ["rev-parse", "origin/main"]).trim(),
    "HEAD and origin/main, read from the SAME pinned worktree, must disagree -- this is the exact "
    + "mismatch a origin/main-relative test would trip on, unrelated to anything the push under "
    + "investigation changed");
  }));

/**
 * The clone-and-pin step the re-check runs, as trunk.yml does it: a fresh clone with `origin/main` pinned at `before`. A linked worktree would share `origin/main` with the checkout, so it is never used.
 * @param primary the checkout the clone is made from
 * @param before the commit the re-check pins at
 * @param parentClone the directory the clone is made in
 */
function reCheckViaClone(primary: string, before: string, parentClone: string) {
  git(primary, ["clone", "--quiet", primary, parentClone]);
  git(parentClone, ["update-ref", "refs/remotes/origin/main", before]);
  git(parentClone, ["checkout", "--quiet", "--detach", before]);
}

test("#775 ACCEPTANCE: after the fix, origin/main read from inside the parent's own clone is BEFORE, "
  + "never the current tip -- the re-check finally answers the question it was built to answer", () => inTempRoot("parent-recheck-fix-", (root) => {
  const { primary, before } = originMove();
  const parentClone = join(root, "parent-clone");
  reCheckViaClone(primary, before, parentClone);

  assert.equal(git(parentClone, ["rev-parse", "HEAD"]).trim(), before,
    "the clone's own tree must still be pinned at BEFORE");
  assert.equal(git(parentClone, ["rev-parse", "origin/main"]).trim(), before,
    "origin/main, read from inside the FIXED re-check's own clone, must be BEFORE -- not the current tip "
    + "of the shared repository, which is what made #718's re-check answer a question about the wrong "
    + "moment in time");

  assert.equal(git(parentClone, ["rev-parse", "HEAD"]).trim(),
    git(parentClone, ["rev-parse", "origin/main"]).trim(),
    "HEAD and origin/main, read from the fixed re-check's own clone, must agree -- the exact property "
    + "the old linked-worktree mechanism could never have");
  }));

test("#775 MUTATION: restoring the old `git worktree add --detach` form against the identical fixture "
  + "reproduces the mismatch again -- proves the fix is what closes the gap, not the fixture", () => inTempRoot("parent-recheck-fix-mutation-", (root) => {
  const { primary, before, currentOriginMain } = originMove();
  const parentWorktree = join(root, "parent-old-form");

  git(primary, ["worktree", "add", "--detach", parentWorktree, before]);

  assert.notEqual(git(parentWorktree, ["rev-parse", "origin/main"]).trim(), before,
    "the old linked-worktree form must still fail to pin origin/main at BEFORE -- if this now passes, "
    + "the fixture stopped exercising the defect, not the fix stopped mattering");
  assert.equal(git(parentWorktree, ["rev-parse", "origin/main"]).trim(), currentOriginMain,
    "and it must read the CURRENT tip instead, the exact mismatch #775 exists to close");
  }));
