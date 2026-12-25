/**
 * Whether a worktree is clean, read four ways over a real scratch tree, and the implicit adoption that depends on that reading.
 */
import { afterEach, test } from "node:test";





import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from "node:fs";





import { execFileSync } from "node:child_process";





import { tmpdir } from "node:os";





import { join } from "node:path";





import assert from "node:assert/strict";
import { claimWithWorktree, implicitAdoptSession, worktreeCleanliness, predecessorGoneReading } from "../../row-claim.ts";





import { sandboxGitEnv as sandboxGitEnvironment } from "../../lib/git-env.ts";





import { forgetActivation } from "../../plugins/active.ts";





import { WT } from "./claim-stalled-fixture.ts";
import type { ImplicitAdoptRule, RefusedClaim, WhyOf, WorktreeWhy } from "./clean-tree.types.ts";




afterEach(() => forgetActivation());

const CLEAN_BRANCH = "agent/clean-respawn-2842";

/**
 * real git, but only ever pointed at the scratch tree; injected so no call reaches a live default seam.
 * @param command the program to run (git)
 * @param arguments_ its arguments
 */
const scratchRun = (command: string, arguments_: string[]) => execFileSync(command, arguments_, { env: sandboxGitEnvironment(), encoding: "utf8" });

function assertCleanTreeIsAdoptedThroughClaim(fx: ReturnType<typeof scratchTree>) {
  const claims: string[] = [];
  const claim = (() => { claims.push("claimed"); return { claimed: true, statusMoved: true }; }) as never;
  const ledgerPath = join(fx.root, "wake-ledger");
  const attempt = () => {
    const adopt = implicitAdoptSession({ worktree: fx.tree, mySession: "worker-2842", exists: existsSync, owner: (w) => readFileSync(join(w, ".a11y-owner"), "utf8").trim(),
      predecessorGone: (s: string) => predecessorGoneReading(s, { ledgerPath }), clean: (w) => worktreeCleanliness({ worktree: w, branch: CLEAN_BRANCH }).clean });
    return claimWithWorktree(2842, "worker-2842", { branch: CLEAN_BRANCH, worktree: fx.tree, adopt, claim, run: scratchRun });
  };
  assert.equal(predecessorGoneReading("worker-2842", { ledgerPath }), null, "no predecessor-gone record exists, and the claim must not need one");
  assert.equal(attempt().claimed, true, "the clean tree is adopted");
  assert.deepEqual(claims, ["claimed"]);
  assert.equal(existsSync(join(fx.tree, "tracked.txt")), true, "and nothing was removed or recreated");

  writeFileSync(join(fx.tree, "new.txt"), "x\n");
  const refused = attempt() as RefusedClaim;
  assert.equal(refused.claimed, false);
  assert.match(refused.reason, /ALREADY EXISTS, stamped by `worker-2842`/);
  assert.match(refused.reason, /YOUR OWN tree.*because it has untracked files \(\?\? new\.txt\).*--adopt=worker-2842/,
    "the refusal names the reading that failed and the exit, instead of only ALREADY EXISTS");
  assert.deepEqual(claims, ["claimed"], "and no claim was written for the refused one");
}

function assertWorktreeReadsFourWays(fx: ReturnType<typeof scratchTree>) {
  assert.deepEqual(worktreeCleanliness({ worktree: fx.tree, branch: CLEAN_BRANCH }), { clean: true },
    "CONTROL: a fresh tree at origin/main, stamped, is clean -- the stamp is this tree's marker (the scratch repo has no .gitignore for it) and is not dirt");
  const why = () => (worktreeCleanliness({ worktree: fx.tree, branch: CLEAN_BRANCH }) as WorktreeWhy).why;

  writeFileSync(join(fx.tree, "tracked.txt"), "two\n");
  assert.match(String(why()), /uncommitted changes to tracked files \(.*tracked\.txt/, "way 1: a tracked file modified");
  fx.git("checkout", "--quiet", "--", "tracked.txt");

  writeFileSync(join(fx.tree, "new.txt"), "x\n");
  assert.match(String(why()), /untracked files \(\?\? new\.txt/, "way 2: an untracked file");
  rmSync(join(fx.tree, "new.txt"));
  assert.equal(why(), undefined, "CONTROL: both dirt readings clear when the dirt does");

  writeFileSync(join(fx.tree, "tracked.txt"), "three\n");
  fx.git("-c", "user.email=t@example.invalid", "-c", "user.name=t", "commit", "--quiet", "-am", "unpushed");
  assert.match(String(why()), /HEAD is 1 commit\(s\) ahead of origin\/main/, "way 3: a commit ahead of origin/main");

  fx.git("checkout", "--quiet", "--detach", "origin/main");
  assert.match(String(why()), /branch `agent\/clean-respawn-2842`'s tip is not an ancestor of origin\/main/,
    "way 4: a HEAD-only reading calls this tree clean; the branch tip says otherwise");
  assert.deepEqual(worktreeCleanliness({ worktree: fx.tree }), { clean: true }, "no branch named and none attached -- nothing to read");
}

/**
 * REAL git on a scratch origin, clone and worktree, because a clean-check that reads only one of the four ways is exactly what a fake `run` cannot catch.
 * @param cwd the tree git runs in
 * @param arguments_ its arguments
 */
const git = (cwd: string, ...arguments_: string[]) => execFileSync("git", ["-C", cwd, ...arguments_], { env: sandboxGitEnvironment(), encoding: "utf8" });

function scratchTree() {
  const root = mkdtempSync(join(tmpdir(), "a11y-clean-tree-"));
  git(root, "init", "--quiet", "--bare", "-b", "main", "origin.git");
  git(root, "clone", "--quiet", "origin.git", "main-clone");
  const clone = join(root, "main-clone");
  git(clone, "config", "user.email", "t@example.invalid");
  git(clone, "config", "user.name", "t");
  writeFileSync(join(clone, "tracked.txt"), "one\n");
  git(clone, "add", "tracked.txt");
  git(clone, "commit", "--quiet", "-m", "base");
  git(clone, "push", "--quiet", "origin", "HEAD:main");
  git(clone, "fetch", "--quiet", "origin");
  const tree = join(root, "wt-2842");
  git(clone, "worktree", "add", "--quiet", "-b", CLEAN_BRANCH, tree, "origin/main");
  writeFileSync(join(tree, ".a11y-owner"), "worker-2842\n");
  return { root, tree, git: (...arguments_: string[]) => git(tree, ...arguments_) };
}


test("#2842 `worktreeCleanliness` reads FOUR ways, and each one alone is refused under its own name (a one-way check is caught)", () => {
  const fx = scratchTree();
  try {
    assertWorktreeReadsFourWays(fx);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("#2842 `worktreeCleanliness` -- a git that cannot answer is NOT clean, and says so", () => {
  const out = worktreeCleanliness({ worktree: "/nonexistent/wt" }, { run: (() => { throw new Error("fatal: cannot change to '/nonexistent/wt'"); }) as never });
  assert.equal(out.clean, false);
  assert.match((out as WhyOf).why, /git could not answer \(fatal: cannot change.*"could not ask" is not "clean"/);
});

test("#2842 `implicitAdoptSession`: a CLEAN own tree is adopted with NO predecessor-gone record; a dirty one, a stranger's, and a live predecessor are not", () => {
  const rule = (over: ImplicitAdoptRule = {}) => implicitAdoptSession({
    worktree: WT, mySession: "worker-2842", exists: () => true,
    owner: () => (over.owner === undefined ? "worker-2842" : over.owner),
    predecessorGone: () => (over.gone === undefined ? null : over.gone),
    clean: () => over.clean ?? true,
  });
  assert.equal(rule(), "worker-2842", "the row's Open-check: own stamped tree, clean, NO record (gone is null) -- adopted");
  assert.equal(rule({ clean: false }), undefined, "CONTROL: the same tree dirty and no record -- refused as before");
  assert.equal(rule({ clean: false, gone: true }), "worker-2842", "CONTROL: dirty with the record is #2748's path, unchanged");
  assert.equal(rule({ owner: "worker-9" }), undefined, "a clean tree stamped by someone else is never adopted");
  assert.equal(rule({ owner: null }), undefined, "nor an unstamped one");
  assert.equal(rule({ gone: false }), undefined, "a reading that the predecessor is ALIVE outranks a clean tree");
});


test("#2842 through `claimWithWorktree` over a real scratch tree: clean proceeds with no record and creates nothing; each dirt is refused, naming it", () => {
  const fx = scratchTree();
  try {
    assertCleanTreeIsAdoptedThroughClaim(fx);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});
