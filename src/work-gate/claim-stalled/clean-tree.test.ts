// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- the claim is given its tracker, run and git, and its account is not what this file tests
/**
 * Whether a worktree is clean, and the implicit adoption that depends on that reading; `clean-tree.e2e.test.ts` reads the four ways over real git.
 */
import { afterEach, test } from "node:test";
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { claimWithWorktree, implicitAdoptSession, worktreeCleanliness, predecessorGoneReading } from "../../row-claim.ts";
import { memoryClaimGit } from "../../row-claim/claim-git-memory.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { WT } from "./claim-stalled-fixture.ts";
import type { ImplicitAdoptRule, RefusedClaim, WhyOf } from "./clean-tree.types.ts";

afterEach(() => forgetActivation());

const CLEAN_BRANCH = "agent/clean-respawn-2842";

function assertCleanTreeIsAdoptedThroughClaim(fx: ReturnType<typeof memoryTree>) {
  const { run } = fx;
  const claims: string[] = [];
  const claim = (() => { claims.push("claimed"); return { claimed: true, statusMoved: true }; }) as never;
  const ledgerPath = join(fx.root, "wake-ledger");
  const attempt = () => {
    const adopt = implicitAdoptSession({ worktree: fx.tree, mySession: "worker-2842", exists: existsSync, owner: (w) => readFileSync(join(w, ".a11y-owner"), "utf8").trim(),
      predecessorGone: (s: string) => predecessorGoneReading(s, { ledgerPath }), clean: (w) => worktreeCleanliness({ worktree: w, branch: CLEAN_BRANCH }, { run }).clean });
    return claimWithWorktree(2842, "worker-2842", { branch: CLEAN_BRANCH, worktree: fx.tree, adopt, claim, run });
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

/** The scratch tree over the in-memory git: real folders and files, and `run` answering for the clone the tree was cut from. */
function memoryTree() {
  const root = temporaryDirectory("a11y-clean-tree-");
  const memory = memoryClaimGit();
  const clone = join(root, "main-clone");
  memory.clone(clone, { "tracked.txt": "one\n" });
  const tree = join(root, "wt-2842");
  memory.git(clone, "worktree", "add", "--quiet", "-b", CLEAN_BRANCH, tree, "origin/main");
  writeFileSync(join(tree, ".a11y-owner"), "worker-2842\n");
  return { root, tree, run: memory.run(clone) };
}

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
  assertCleanTreeIsAdoptedThroughClaim(memoryTree());
});
