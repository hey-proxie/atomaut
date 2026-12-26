// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the injected `run` answers only `git`, in a throwaway repository; the row's claim record is read from the fake code host, which holds the row and no claim record
/**
 * The fixture is the in-memory git, which `claim-git.e2e.test.ts` holds to real git: the merge question is git's own, so a `run` written for one case would answer the code's own guess.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claimWithWorktree, claimLineFor, worktreeTargetReason } from "../../row-claim-program.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { REPO } from "../../project/project-identity.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { RefusedClaim } from "../index.types.ts";
import type { Probe, ProbeBody, ReplacedTipClaim } from "./row-claim-merged-branch.types.ts";
import { memoryClaimGit } from "../../row-claim/claim-git-memory.test.support.ts";

const ROW = 9;
const memory = memoryClaimGit();

afterEach(() => forgetActivation());
const CELLS = {
  mergedFree: `agent/merged-free-${ROW}`,
  mergedHeld: `agent/merged-held-${ROW}`,
  unmergedFree: `agent/unmerged-free-${ROW}`,
  unmergedHeld: `agent/unmerged-held-${ROW}`,
};

/**
 * Runs `body` on a fresh probe, and removes the probe's directory afterwards whatever `body` does.
 * @param body the checks to run on the probe
 */
function withProbe(body: ProbeBody): void {
  const probe = makeProbe();
  try {
    body(probe);
  } finally {
    rmSync(probe.dir, { recursive: true, force: true });
  }
}

/** A bare origin holding main (two commits), and a clone with the four branches, its own checkout detached so `main` is not a fifth branch. */
function makeProbe(): Probe {
  codeHostHoldingTheRow();
  const directory = mkdtempSync(join(tmpdir(), "merged-branch-"));
  const clone = join(directory, "clone");
  memory.clone(clone, {});
  const sh = memory.git;
  const commit = (message: string) => {
    writeFileSync(join(clone, "f.txt"), `${message}\n`);
    sh(clone, "add", "f.txt");
    sh(clone, "commit", "--quiet", "-m", message);
  };
  commit("first");
  sh(clone, "branch", CELLS.mergedFree);
  sh(clone, "branch", CELLS.mergedHeld);
  commit("second");
  sh(clone, "push", "--quiet", "origin", "main");
  const commitOnNewBranch = (branch: string) => {
    sh(clone, "switch", "--quiet", "-c", branch);
    commit(`work on ${branch}`);
    sh(clone, "switch", "--quiet", "main");
  };
  for (const unmerged of [CELLS.unmergedFree, CELLS.unmergedHeld]) commitOnNewBranch(unmerged);
  const heldTrees = [CELLS.mergedHeld, CELLS.unmergedHeld].map((branch) => {
    const tree = join(directory, `tree-${branch.split("/", 2)[1]}`);
    sh(clone, "worktree", "add", "--quiet", tree, branch);
    return tree;
  });
  sh(clone, "switch", "--quiet", "--detach");
  sh(clone, "branch", "-D", "main");
  const run = memory.run(clone);
  return { clone, dir: directory, run, git: (...commandArguments) => sh(clone, ...commandArguments), heldTrees };
}
/** The code host holds row 9 with no claim record on it, which is what `branchOwnerText` reads to say who owns a branch. */
function codeHostHoldingTheRow() {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  host.rowsWorld.rows.set(ROW, fakeRow(host.rowsWorld, ROW, { title: "A row" }));
  substituteCodeHost(host);
}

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

/**
 * Asserts that a claim over `branch` is refused, and that the refusal happens before any stamp or claim is written.
 * @param probe the probe repository
 * @param branch the branch the claim is made over
 */
function assertClaimRefusedBeforeWrite(probe: Probe, branch: string): void {
  const worktree = join(probe.dir, `wt-${branch.split("/", 2)[1]}`);
  const got = claimWithWorktree(ROW, "worker-9", {
    branch, worktree, run: probe.run as never, stamp: () => assert.fail("a refused claim stamps nothing"),
    claim: (() => assert.fail("a refused claim claims nothing")) as never,
  });
  assert.equal(got.claimed, false, branch);
  assert.match((got as RefusedClaim).reason, /ALREADY EXISTS locally/);
}

test("#3745 THE CLAIM over each of the other three refuses before any write and moves no branch", () => {
  withProbe((probe) => {
    const before = probe.git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads");
    for (const branch of [CELLS.mergedHeld, CELLS.unmergedFree, CELLS.unmergedHeld]) assertClaimRefusedBeforeWrite(probe, branch);
    assert.equal(probe.git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads"), before);
  });
});
