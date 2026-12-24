/**
 * Refuse only the unlabelled stash and the pop onto a live branch: a refusal of every `refs/stash` update would stop `pop`, `drop` and `clear`, since all three move that ref.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, copyFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ownerOf, stashLines } from "../worktree/stash-whose.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { testEach } from "../lib/test-each.ts";
import { HOME_CHECKOUT } from "../project/project-config.ts";

/**
 * Git has no pre-stash hook and `pre-commit` cannot see a stash, so this is the only hook that observes one; exiting non-zero in the prepared phase aborts it with the working tree untouched. It cannot stop a pop from applying the entry, only the final delete of `refs/stash`, and a kept pointer keeps the commit recoverable by its sha.
 */
const HOOK = join(HOME_CHECKOUT, "scripts/git-hooks/reference-transaction");

/**
 * A real repository, a real second worktree, and the REAL hook, copied in rather than symlinked so the test exercises the shipped file and not a path that happens to resolve. `refs/stash` lives in the common git dir, so a one-worktree fixture would pass whatever the guard did.
 * The hook is made executable because git ignores one that is not, which would make every test pass having exercised nothing; `cpSync`'s `mode` is a copy flag, not permissions.
 */
function twoWorktrees(): { main: string; second: string; cleanup: () => void } {
  const root = mkdtempSync(join(tmpdir(), "stash-guard-"));
  const main = join(root, "main");
  mkdirSync(main);
  git(main, ["init", "-q", "-b", "main", "."]);
  git(main, ["config", "user.email", "t@example.com"]);
  git(main, ["config", "user.name", "t"]);
  writeFileSync(join(main, "a.txt"), "one\n");
  git(main, ["add", "a.txt"]);
  git(main, ["commit", "-qm", "first"]);

  const hooks = join(main, "hooks");
  mkdirSync(hooks);
  const installed = join(hooks, "reference-transaction");
  copyFileSync(HOOK, installed);
  chmodSync(installed, 0o755);
  git(main, ["config", "core.hooksPath", hooks]);

  const second = join(root, "second");
  git(main, ["worktree", "add", "-q", "-b", "other", second]);
  return { main, second, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

/**
 * Runs git in `cwd` and returns `{code, stderr}` rather than throwing, since the refusal is the result here. `spawnSync` is used because `execFileSync` hands back stderr only when the process threw, so a warning printed on a successful pop or drop would be dropped.
 * @param cwd the worktree to run git in
 * @param args the git arguments
 */
function git(cwd: string, args: string[]): { code: number; stderr: string } {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env: sandboxGitEnv() });
  return { code: result.status ?? 1, stderr: result.stderr ?? "" };
}

function assertStashIsShared(main: string, second: string): void {
  writeFileSync(join(main, "a.txt"), "changed in main\n");
  assert.equal(git(main, ["stash", "push", "-m", "main: mine"]).code, 0);
  const listed = execFileSync("git", ["stash", "list"], { cwd: second, encoding: "utf8", env: sandboxGitEnv() });
  assert.match(listed, /main: mine/,
    "the second worktree can see -- and therefore pop -- a stash the first one made");
}

test("THE PREMISE: refs/stash is SHARED — a stash made in one worktree is visible in the other", () => {
  const { main, second, cleanup } = twoWorktrees();
  try {
    assertStashIsShared(main, second);
  } finally { cleanup(); }
});

type Git = ReturnType<typeof git>;
type Dirs = { main: string; second: string };

function assertRefusal(result: Git, scenario: { refusedMessage: string; check: (result: Git, dirs: Dirs) => void }, dirs: Dirs): void {
  assert.notEqual(result.code, 0, scenario.refusedMessage);
  scenario.check(result, dirs);
}

testEach("the guard REFUSES a stash it cannot name, or a pop onto a live branch, and keeps the work", [
  {
    name: "an UNLABELLED stash is refused, and the change stays in the working tree",
    refusedMessage: "an unlabelled stash must not succeed",
    attempt: (main: string): Git => {
      writeFileSync(join(main, "a.txt"), "unsaved work\n");
      return git(main, ["stash", "push"]);
    },
    check: (result: Git, { main }: Dirs) => {
      assert.match(result.stderr, /carries no message/);
      assert.match(result.stderr, /SHARED between all worktrees/, "it must say WHY, not just refuse");
      assert.match(result.stderr, /git stash push -m/, "and name the exact remedy");
      const content = execFileSync("cat", [join(main, "a.txt")], { encoding: "utf8" });
      assert.equal(content, "unsaved work\n", "the working tree keeps the change when the stash is refused");
      assert.equal(execFileSync("git", ["stash", "list"], { cwd: main, encoding: "utf8", env: sandboxGitEnv() }), "",
        "and nothing reached the shared pile");
    },
  },
  {
    name: "a pop whose named branch is checked out LIVE in another worktree right now is REFUSED -- #1896",
    refusedMessage: "a pop taking a LIVE worktree's own branch must not succeed silently",
    attempt: (main: string, second: string): Git => {
      writeFileSync(join(main, "a.txt"), "mine on main\n");
      assert.equal(git(main, ["stash", "push", "-m", "quick fix"]).code, 0);
      writeFileSync(join(second, "b.txt"), "second's own unrelated work\n");
      return git(second, ["stash", "pop"]);
    },
    check: (result: Git, { main, second }: Dirs) => {
      assert.match(result.stderr, /REFUSED/);
      assert.match(result.stderr, /'main'/, "names the branch the stash was actually made on");
      assert.match(result.stderr, new RegExp(main.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
        "names A's worktree path, not just its branch");
      assert.match(result.stderr, /stash:whose/);

      assert.doesNotThrow(() => execFileSync("git", ["rev-parse", "-q", "--verify", "refs/stash"],
        { cwd: main, encoding: "utf8", env: sandboxGitEnv() }),
        "the stash commit itself survives the refused delete -- nothing was garbage-collected");

      assert.equal(execFileSync("cat", [join(second, "b.txt")], { encoding: "utf8" }), "second's own unrelated work\n",
        "an unrelated file in B's working tree is untouched by the refused pop");
    },
  },
], (scenario) => {
  const { main, second, cleanup } = twoWorktrees();
  try {
    assertRefusal(scenario.attempt(main, second), scenario, { main, second });
  } finally { cleanup(); }
});

function assertLabelledStashProceeds(main: string): void {
  writeFileSync(join(main, "a.txt"), "labelled work\n");
  assert.equal(git(main, ["stash", "push", "-m", "agent/my-branch: wip"]).code, 0);
  assert.match(execFileSync("git", ["stash", "list"], { cwd: main, encoding: "utf8", env: sandboxGitEnv() }),
    /agent\/my-branch: wip/);
}

test("a LABELLED stash proceeds — the guard must not stop the practice, only the anonymity", () => {
  const { main, cleanup } = twoWorktrees();
  try {
    assertLabelledStashProceeds(main);
  } finally { cleanup(); }
});

function assertPopDropClearNotRefused(main: string): void {
  writeFileSync(join(main, "a.txt"), "work\n");
  git(main, ["stash", "push", "-m", "agent/x: one"]);
  assert.equal(git(main, ["stash", "pop"]).code, 0, "pop must work");
  git(main, ["stash", "push", "-m", "agent/x: two"]);
  assert.equal(git(main, ["stash", "drop"]).code, 0, "drop must work");
  writeFileSync(join(main, "a.txt"), "work again\n");
  git(main, ["stash", "push", "-m", "agent/x: three"]);
  assert.equal(git(main, ["stash", "clear"]).code, 0, "clear must work");
}

test("pop, drop and clear are NOT refused — the first version broke all three", () => {
  const { main, cleanup } = twoWorktrees();
  try {
    assertPopDropClearNotRefused(main);
  } finally { cleanup(); }
});


function assertPopAfterSwitchWarns(main: string, second: string): void {
  writeFileSync(join(main, "a.txt"), "mine on main\n");
  assert.equal(git(main, ["stash", "push", "-m", "quick fix"]).code, 0);
  assert.equal(git(main, ["checkout", "-q", "--detach", "HEAD"]).code, 0,
    "main releases the branch -- 'main' is no longer checked out anywhere");

  const result = git(second, ["stash", "pop"]);
  assert.equal(result.code, 0, "the pop still succeeds -- #305 already ruled out refusing the general case");
  assert.match(result.stderr, /WARNING/);
  assert.doesNotMatch(result.stderr, /REFUSED/);
  assert.match(result.stderr, /'main'/, "names the branch the stash was actually made on");
  assert.match(result.stderr, /'other'/, "names the branch popping it now");
  assert.match(result.stderr, /stash:whose/, "points at the manual check #305 already named");
}

test("the identical pop, once A has switched off that branch, warns but still succeeds -- unchanged from #1872", () => {
  const { main, second, cleanup } = twoWorktrees();
  try {
    assertPopAfterSwitchWarns(main, second);
  } finally { cleanup(); }
});

function assertSameBranchPopQuiet(main: string): void {
  writeFileSync(join(main, "a.txt"), "mine\n");
  assert.equal(git(main, ["stash", "push", "-m", "quick fix"]).code, 0);
  const result = git(main, ["stash", "pop"]);
  assert.equal(result.code, 0);
  assert.doesNotMatch(result.stderr, /WARNING/);
}

test("a SAME-branch pop stays quiet -- nothing new to say", () => {
  const { main, cleanup } = twoWorktrees();
  try {
    assertSameBranchPopQuiet(main);
  } finally { cleanup(); }
});

function assertUnreadableSubjectWarnsNothing(main: string): void {
  const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
  const sha = execFileSync("git", ["commit-tree", "-m", "not a stash-shaped subject at all", EMPTY_TREE],
    { cwd: main, encoding: "utf8", env: sandboxGitEnv() }).trim();
  assert.equal(git(main, ["update-ref", "refs/stash", sha]).code, 0,
    "creation is refused only for the default 'WIP on' subject, not any other text");
  const result = git(main, ["update-ref", "-d", "refs/stash"]);
  assert.equal(result.code, 0);
  assert.doesNotMatch(result.stderr, /WARNING/);
}

test("a subject the #290 parser cannot read warns about nothing -- 'cannot tell' isn't 'mismatch'", () => {
  const { main, cleanup } = twoWorktrees();
  try {
    assertUnreadableSubjectWarnsNothing(main);
  } finally { cleanup(); }
});

function assertAnyEnvHonoured(main: string): void {
  writeFileSync(join(main, "a.txt"), "deliberate\n");
  execFileSync("git", ["stash", "push"],
    { cwd: main, env: { ...sandboxGitEnv(), A11Y_STASH_ANY: "1" } });
  assert.match(execFileSync("git", ["stash", "list"], { cwd: main, encoding: "utf8", env: sandboxGitEnv() }), /WIP on main/);
}

test("A11Y_STASH_ANY=1 is honoured, so the guard has a named way through", () => {
  const { main, cleanup } = twoWorktrees();
  try {
    assertAnyEnvHonoured(main);
  } finally { cleanup(); }
});

function assertSecondWorktreeRefuses(second: string): void {
  writeFileSync(join(second, "a.txt"), "work in the second tree\n");
  const result = git(second, ["stash", "push"]);
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /carries no message/);
}

test("the guard fires in the SECOND worktree too — it is the common dir, not one checkout", () => {
  const { second, cleanup } = twoWorktrees();
  try {
    assertSecondWorktreeRefuses(second);
  } finally { cleanup(); }
});

test("stash:whose reads the branch out of BOTH subject shapes", () => {
  assert.deepEqual(ownerOf("WIP on agent/foo: abc1234 some commit"), { branch: "agent/foo", label: null });
  assert.deepEqual(ownerOf("On agent/foo: my message"), { branch: "agent/foo", label: "my message" });
  assert.deepEqual(ownerOf("something else entirely"), { branch: null, label: null },
    "an unrecognised shape must not be guessed at -- 'cannot tell' and 'no branch' differ");
});

test("stash:whose calls out an unlabelled stash, since the guard cannot reach ones already made", () => {
  const lines = stashLines([{ ref: "stash@{0}", subject: "WIP on agent/foo: abc1234 c" }]);
  assert.match(lines[0], /on agent\/foo/);
  assert.match(lines[0], /NO MESSAGE/);
  assert.match(stashLines([])[0], /No stashes/,
    "empty must read as empty rather than as an error");
});
