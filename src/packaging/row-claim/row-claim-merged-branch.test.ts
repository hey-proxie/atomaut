/**
 * The fixture is the in-memory git, which `claim-git.e2e.test.ts` holds to real git: the merge question is git's own, so a `run` written for one case would answer the code's own guess.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { claimWithWorktree } from "../../row-claim/claim-writes/worktree-claim.ts";
import { claimLineFor } from "../../row-claim/command/claim-cli-arguments.ts";
import { worktreeTargetReason } from "../../row-claim/worktree/worktree-git-readings.ts";
import { CELLS,ROW, withProbe } from "./row-claim-merged-branch.test.support.ts";
import type { Probe, ReplacedTipClaim } from "./row-claim-merged-branch.types.ts";

afterEach(() => forgetActivation());

const target = (branch: string) => ({ branch, worktree: "../wt-9", issueNumber: ROW });

const reasonFor = (probe: Probe, branch: string) => worktreeTargetReason(target(branch), { run: probe.run as never, exists: () => false });

test("#3745 CONTROL: the probe holds exactly four local branches, one per cell, and the cells are what they claim to be", () => {
  withProbe((probe) => {
    const branches = probe.git("for-each-ref", "--format=%(refname:short)", "refs/heads").trim().split("\n");
    assert.deepEqual(branches.toSorted(compareCodeUnits), Object.values(CELLS).toSorted(compareCodeUnits), "the population is DERIVED from git, and it is four");
    assert.equal(branches.length, 4);
    const merged = probe.git("for-each-ref", "--merged", "origin/main", "--format=%(refname:short)", "refs/heads").trim().split("\n").toSorted(compareCodeUnits);
    assert.deepEqual(merged, [CELLS.mergedFree, CELLS.mergedHeld].toSorted(compareCodeUnits), "git itself calls exactly two of them merged");
    const held = probe.git("worktree", "list", "--porcelain");
    for (const branch of [CELLS.mergedHeld, CELLS.unmergedHeld]) assert.match(held, new RegExp(String.raw`branch refs/heads/${branch}\n`));
    for (const branch of [CELLS.mergedFree, CELLS.unmergedFree]) assert.doesNotMatch(held, new RegExp(String.raw`branch refs/heads/${branch}\n`));
  });
});

test("#3745 ACCEPTANCE: exactly the merged-and-free branch lets the claim go ahead; the other three are refused, saying why", () => {
  withProbe((probe) => {
    assert.equal(reasonFor(probe, CELLS.mergedFree), null, "merged into origin/main and held by no worktree: nothing to lose");
    const unmergedFree = String(reasonFor(probe, CELLS.unmergedFree));
    assert.match(unmergedFree, /ALREADY EXISTS locally .*NOT merged into origin\/main, 1 commit\(s\) ahead\. Refusing before any write\./);
    assert.doesNotMatch(unmergedFree, /held by the worktree/);
    const mergedHeld = String(reasonFor(probe, CELLS.mergedHeld));
    assert.match(mergedHeld, /merged into origin\/main, and held by the worktree .*tree-merged-held-9\. Refusing before any write\./);
    assert.doesNotMatch(mergedHeld, /NOT merged/);
    const unmergedHeld = String(reasonFor(probe, CELLS.unmergedHeld));
    assert.match(unmergedHeld, /NOT merged into origin\/main, 1 commit\(s\) ahead, and held by the worktree .*tree-unmerged-held-9\./);
    assert.equal(reasonFor(probe, `agent/no-such-branch-${ROW}`), null, "CONTROL: a name nobody holds is not refused by this rule either");
  });
});

test("#3745 a merge state git cannot read is a refusal, never a free branch", () => {
  withProbe((probe) => {
    const noMain = (command: string, commandArguments: string[]) => {
      if (commandArguments[0] === "merge-base" || commandArguments[0] === "rev-list") throw Object.assign(new Error("fatal: Not a valid object name origin/main"), { status: 128 });
      return probe.run(command, commandArguments);
    };
    const reason = String(worktreeTargetReason(target(CELLS.mergedFree), { run: noMain as never, exists: () => false }));
    assert.match(reason, /NOT known to be merged into origin\/main \(git could not say: fatal: Not a valid object name origin\/main\)/);
    const noList = (command: string, commandArguments: string[]) => {
      if (commandArguments[0] === "worktree") throw new Error("fatal: worktree list refused");
      return probe.run(command, commandArguments);
    };
    const listRefusal = worktreeTargetReason(target(CELLS.mergedFree), { run: noList as never, exists: () => false });
    assert.match(String(listRefusal),
      /held by the worktree \(git could not list the worktrees: fatal: worktree list refused\)/);
  });
});

test("#3745 THE CLAIM recreates the merged-and-free name at origin/main, keeps the old tip reachable, and says what it replaced", () => {
  withProbe((probe) => {
    const oldTip = probe.git("rev-parse", CELLS.mergedFree).trim();
    const main = probe.git("rev-parse", "origin/main").trim();
    assert.notEqual(oldTip, main, "CONTROL: the leftover is behind main, so recreating it is visible");
    const worktree = join(probe.dir, "wt-9");
    const claimed = claimWithWorktree(ROW, "worker-9", {
      branch: CELLS.mergedFree, worktree, run: probe.run as never, stamp: () => undefined,
      claim: (() => ({ claimed: true, statusMoved: true })) as never,
    });
    assert.equal(claimed.claimed, true);
    assert.equal((claimed as ReplacedTipClaim).replacedTip, oldTip, "the old tip's sha is in the claim's output");
    assert.equal(probe.git("rev-parse", CELLS.mergedFree).trim(), main, "the name now sits at the new start point");
    probe.git("merge-base", "--is-ancestor", oldTip, "origin/main");
    assert.match(claimLineFor("claim", { issueNumber: ROW, mySession: "worker-9" }, { branch: CELLS.mergedFree, worktree, replacedTip: oldTip }), new RegExp(`old tip ${oldTip}`));
    assert.doesNotMatch(claimLineFor("claim", { issueNumber: ROW, mySession: "worker-9" }, { branch: CELLS.mergedFree, worktree }), /old tip/);
  });
});
