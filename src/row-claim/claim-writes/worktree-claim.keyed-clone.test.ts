/** Tests of `worktree-claim.ts`. */
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { afterEach,test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import type { ClaimTreeDependencies, ReasonRecord, SeenRecord } from "../../row-claim.types.ts";
import { ROW, SESSION, TRACKER } from "../two-tracker-fake.ts";
import { git,withTwoCheckouts } from "./row-claim.test.support.ts";
import { claimWithWorktree } from "./worktree-claim.ts";

const stamp = () => {};

afterEach(() => forgetActivation());

test("a keyed claim's worktree is made FROM THE TRACKER'S CLONE, not from the directory the process runs in, and #2014's row-branch rule asks THAT origin", () => {
  withTwoCheckouts((fx) => {
    const inPrimary = (command: string, arguments_: string[]) => {
      if (command !== "git") throw new Error(`no ${command} here`);
      return git(fx.primary, ...arguments_);
    };
    const claim = ((_n: number, _s: string, dependencies: ClaimTreeDependencies) => ({ claimed: true, statusMoved: true, seen: dependencies.worktree })) as never;

    const control = claimWithWorktree(ROW, SESSION, { branch: "agent/x-agent-org-575", worktree: "../wt-agent-org-575", run: inPrimary, claim, stamp,
      exists: () => false });
    assert.equal(control.claimed, false);
    assert.match((control as ReasonRecord).reason, /origin already holds a branch for row #?575|someone-elses-575/, "the control is refused by the OTHER repository's branch");

    const tree = resolve(fx.dir, "wt-agent-org-575");
    const result = claimWithWorktree(ROW, SESSION, { branch: "agent/x-agent-org-575", worktree: "../wt-agent-org-575", run: inPrimary, claim, stamp,
      claimDeps: { tracker: TRACKER }, clone: fx.keyed });
    assert.equal(result.claimed, true, `the keyed claim is not refused by the first tracker's branch: ${JSON.stringify(result)}`);
    assert.equal((result as SeenRecord).seen, tree, "the claim is handed (and records) the absolute path the tree was made at");
    assert.match(git(fx.keyed, "worktree", "list", "--porcelain"), new RegExp(String.raw`worktree ${tree}\n`), "the tree is a worktree of the KEYED clone");
    assert.match(git(fx.keyed, "branch", "--list", "agent/x-agent-org-575"), /agent\/x-agent-org-575/);
    assert.doesNotMatch(git(fx.primary, "worktree", "list", "--porcelain"), /wt-agent-org-575/, "and not of the checkout the process ran in");
    assert.equal(git(fx.primary, "branch", "--list", "agent/x-agent-org-575").trim(), "", "whose branch list never saw the name");
  });
});

test("CONTROL: the first tracker's claim that throws leaves what it made for `decline`, exactly as before -- the rollback is the keyed claim's alone", () => {
  withTwoCheckouts((fx) => {
    const run = (command: string, arguments_: string[]) => git(fx.keyed, ...(command === "git" ? arguments_ : []));
    const claim = (() => { throw Object.assign(new Error("boom"), { landed: ["labels"] }); }) as never;
    assert.throws(() => claimWithWorktree(ROW, "worker-575", { branch: "agent/x-575", worktree: resolve(fx.dir, "wt-575"), run: run as never, claim, stamp: () => {} }),
      (error: Error) => /boom/.test(error.message) && !/UNDONE/.test(error.message));
    assert.match(git(fx.keyed, "worktree", "list", "--porcelain"), /wt-575/, "the tree is still there");
  });
});
