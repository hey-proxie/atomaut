/** Tests of `worktree-claim.ts`. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach,test } from "node:test";

import { BRANCH, claimIn, git, memory,recorder, ROW, SESSION, withRepository } from "../../packaging/row-claim/row-claim-installs-worktree.test.support.ts";
import type { InstallOutcome } from "../../packaging/row-claim/row-claim-installs-worktree.types.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { claimWithWorktree } from "./worktree-claim.ts";

afterEach(() => forgetActivation());

test("a tree that already has `node_modules` is not installed over, ", () => {
  withRepository({}, (fx) => {
    const calls: Parameters<typeof recorder>[0] = [];
    const result = claimIn(fx, { exec: recorder(calls), stamp: (worktree) => mkdirSync(resolve(worktree, "node_modules")) });
    assert.equal(result.claimed, true);
    assert.deepEqual(calls, []);
    assert.equal("install" in result, false);
  });
});

test("a failure with no stderr (a timeout, `pnpm` missing) is still a line: the message's first line", () => {
  withRepository({}, (fx) => {
    const spawnFailure = Object.assign(new Error("spawnSync pnpm ENOENT"), { code: "ENOENT" });
    const result = claimIn(fx, { exec: recorder([], { fail: spawnFailure }) });
    assert.equal(result.claimed, true);
    assert.equal((result as InstallOutcome).install, "install failed: spawnSync pnpm ENOENT");
  });
});

test("a claim that is REFUSED installs nothing, and an ADOPTED tree (somebody's work) is not installed in", () => {
  withRepository({}, (fx) => {
    const calls: Parameters<typeof recorder>[0] = [];
    const refused = claimIn(fx, { exec: recorder(calls), claimed: false });
    assert.equal(refused.claimed, false);
    assert.deepEqual(calls, [], "the tree was removed with the refusal; there is nothing to install in");
  });
  withRepository({}, (adopted) => {
    const calls: Parameters<typeof recorder>[0] = [];
    git(adopted.checkout, "worktree", "add", "--quiet", "-b", BRANCH, adopted.tree, "origin/main");
    writeFileSync(resolve(adopted.tree, ".claim-owner"), "worker-agent-org-850\n");
    claimWithWorktree(ROW, SESSION, { branch: BRANCH, worktree: adopted.tree, adopt: "worker-agent-org-850", clone: adopted.checkout,
      claim: (() => ({ claimed: true, statusMoved: true })) as never, stamp: () => {}, owner: () => "worker-agent-org-850", exec: recorder(calls), run: memory.run(adopted.checkout) });
    assert.deepEqual(calls, []);
  });
});
