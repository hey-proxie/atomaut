import { buildHeldFixture, buildStandingFixture, LONG_AFTER, newRepository, pruneWorktrees, repositoryAt, withRemoved } from "./prune-worktrees-fixture.ts";

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { afterEach, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { fakeRunner } from "../../prune-worktrees/git-run-fixture.ts";
import { cliWorktreeGit, deliveredOwnCommit, formatAppliedReport, heldByOwner } from "../../prune-worktrees/prune-worktrees-program.ts";
import type { StatedRefusal } from "./owner-holds.types.ts";

afterEach(() => forgetActivation());

test("#2020: a STAMPED tree with no commit of its own is refused -- while a STAMPED delivered tree is still removed", () => {
  const { root, delivered, held } = buildHeldFixture();
  withRemoved([root], () => {
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.deepEqual(report.held.map((r) => r.path), [held],
      "the claimed tree must be the only one refused: it is merged, clean and hours idle, and every one of "
      + "those facts is also true of the delivered tree beside it");
    assert.ok(existsSync(held), "and it must still be on disk");
    assert.ok(report.removed.some((r) => r.path === delivered),
      "a branch whose own commits are merged into origin/main holds nothing anyone is waiting on -- it must "
      + "still be removed, or this is `stop pruning` wearing a better name");
    assert.equal(existsSync(delivered), false);
    assert.match(report.held[0].reason, /is stamped worker-capture and its HEAD is a commit on origin\/main's own first-parent line/);
  });
});

test("#2020: `origin/main..HEAD` reads 0 on BOTH trees -- the count cannot tell them apart, first-parent membership can", () => {
  const { root, delivered, held, mainTip } = buildHeldFixture();
  withRemoved([root], () => {
    const { git } = repositoryAt(root);
    for (const branch of ["agent/delivered-1948", "agent/held-1908"]) {
      assert.equal(git.commitsAhead(branch), 0,
        "the measurement this fix rests on: 'no commits ahead' is true of a finished branch AND of one that "
        + "never committed, so a remedy written on that count would refuse or remove both together");
    }
    const mainLine = git.mainLine();
    assert.equal(deliveredOwnCommit(held, mainLine, { git }), false);
    assert.equal(deliveredOwnCommit(delivered, mainLine, { git }), true);
    assert.ok(mainLine?.has(mainTip), "the merge commit is on main's own line; the branch tip it merged is not");
  });
});

test("#2020: an UNSTAMPED tree of the same shape is still removed -- the named gap, pinned rather than discovered", () => {
  const { root, held, unstamped } = buildHeldFixture();
  withRemoved([root], () => {
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.ok(report.removed.some((r) => r.path === unstamped));
    assert.equal(existsSync(unstamped), false);
    assert.deepEqual(report.held.map((r) => r.path), [held], "and the stamped tree beside it is still refused");
  });
});

test("#2020: a stamped tree whose delivery could not be determined is REFUSED, never guessed finished", () => {
  const { root, held } = buildHeldFixture();
  withRemoved([root], () => {
    const { git } = repositoryAt(root);
    const failing = cliWorktreeGit(root, fakeRunner({ fails: () => 128 }).run);
    assert.equal(deliveredOwnCommit(held, null, { git }), "unknown", "no readable main line is not 'it delivered'");
    const refusal = heldByOwner(held, null, { git });
    assert.equal(refusal.refused, true);
    assert.match((refusal as StatedRefusal).reason, /could not be determined/);
    assert.equal(deliveredOwnCommit(held, new Set(["deadbeef"]), { git: failing }), "unknown");
    const noMain = newRepository();
    noMain.forgetMain();
    assert.equal(noMain.git.mainLine(), null);
    assert.equal(failing.mainLine(), null,
      "a repository with no origin/main answers null -- never an empty Set, which would read as 'nothing is "
      + "on main's line' and make every stamped tree look delivered");
  });
});

test("#2020: the report prints the refusal and its owner under its own heading, never under `removed`", () => {
  const { root, held, delivered } = buildHeldFixture();
  withRemoved([root], () => {
    const text = formatAppliedReport(pruneWorktrees(root, { now: LONG_AFTER() }));
    assert.match(text, /refused 1 HELD worktree\(s\) -- each line says what holds it/);
    assert.ok(text.includes(`  ${held}  (agent/held-1908): ${held} is stamped worker-capture`));
    assert.ok(text.includes(`  ${delivered}  (agent/delivered-1948)`), "and the delivered tree is named under `removed`");
    assert.doesNotMatch(text.split("refused 1 HELD", 1)[0], new RegExp(RegExp.escape(held)),
      "the held tree must not appear in the removed list above the heading");
  });
});

test("#2149: a stamped DETACHED tree whose own work has merged is REFUSED -- while a delivered ROW tree and an unstamped tree are still removed", () => {
  const { root, standing, delivered, unstamped, standingTip } = buildStandingFixture();
  withRemoved([root], () => {
    const { git } = repositoryAt(root);
    const mainLine = git.mainLine();
    assert.equal(deliveredOwnCommit(standing, mainLine, { git }), true);
    assert.equal(mainLine?.has(standingTip), false);
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.ok(report.held.some((r) => r.path === standing), "the standing tree must be refused after its work merged");
    assert.ok(existsSync(standing), "and still on disk");
    assert.match(report.held.find((r) => r.path === standing)?.reason ?? "", /stamped ceo and its HEAD is detached/);
    assert.ok(report.removed.some((r) => r.path === delivered),
      "a stamped tree ON ITS OWN BRANCH whose work merged is a disposable row tree and must still be removed");
    assert.ok(report.removed.some((r) => r.path === unstamped), "and a tree with no claim on it is still removed");
    assert.equal(existsSync(delivered), false);
  });
});

test("#2149: the same standing tree is refused straight from `heldByOwner`, with a delivered row tree as the control in one call", () => {
  const { root, standing, delivered } = buildStandingFixture();
  withRemoved([root], () => {
    const { git } = repositoryAt(root);
    const mainLine = git.mainLine();
    assert.equal(heldByOwner(standing, mainLine, { git }).refused, true);
    assert.deepEqual(heldByOwner(delivered, mainLine, { git }), { refused: false },
      "the gate answers at all: a branch-attached delivered tree passes through it");
    assert.equal(git.branchState(standing), false);
    assert.equal(git.branchState(delivered), true);
  });
});

test("#2149: a stamped tree whose branch state cannot be read is REFUSED, never read as a disposable row tree", () => {
  const { root, delivered } = buildStandingFixture();
  withRemoved([root], () => {
    const failing = cliWorktreeGit(root, () => { throw new Error("no"); });
    assert.equal(failing.branchState(delivered), "unknown");
    assert.equal(cliWorktreeGit(root, () => "\n").branchState(delivered), "unknown");
    const refusal = heldByOwner(delivered, repositoryAt(root).git.mainLine(), { git: failing });
    assert.equal(refusal.refused, true);
    assert.match((refusal as StatedRefusal).reason, /whether it has a branch of its own could not be determined/);
  });
});
