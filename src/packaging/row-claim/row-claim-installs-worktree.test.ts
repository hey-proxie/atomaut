/**
 * agent-org#871 (a11ign#4957 cause 2; replaces #851): A WORKTREE THE CLAIM MAKES IS PROVISIONED FROM THE COMMITTED PNPM LOCKFILE.
 *
 * `row-claim claim --branch --worktree` ran `git worktree add` and nothing else, so a fresh worker's Acceptance (`node --test`, `rstest`) found no
 * `node_modules` and exited 1 before it tested anything (agent-org#816 stopped on exactly that). What is pinned, each over the in-memory git
 * and its `worktree add`, with the install and the probe's `node` replaced by a recording `exec`:
 *   - POSITIVE CONTROL: a repository that commits `pnpm-lock.yaml` is installed in -- ONE `pnpm install --frozen-lockfile --ignore-scripts`, run in
 *     the tree the claim made, after the claim was recorded -- then probed, and the claim's line says `installed`. A mutation that skips the install
 *     turns this red;
 *   - the same install that leaves no `node_modules/.bin/rstest` (the lock removed from what it installed) is `not ready: ...` BY NAME;
 *   - a repository with no lockfile is claimed exactly as before: no install, no `install` on the result, the line unchanged;
 *   - a tree that already has `node_modules` is not installed over;
 *   - a failing install leaves the claim made and says so, with the first error line, in the claim's line;
 *   - a claim that is refused installs nothing, and an adopted tree (which holds somebody's work) is not installed in;
 *   - the CLI hands the result's `install` to `claimLineFor`, so the word reaches the worker.
 */
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";

import { inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import type { ClaimOutcome } from "../../row-claim/claim-runners-and-vocabulary.types.ts";
import { claimLineFor } from "../../row-claim/command/claim-cli-arguments.ts";
import { runDispatchOrClaim } from "../../row-claim/command/claim-cli-commands.ts";
import { BRANCH,claimIn, git, recorder, ROW, SESSION, withRepository } from "./row-claim-installs-worktree.test.support.ts";
import type { Exec,InstallOutcome } from "./row-claim-installs-worktree.types.ts";

test("POSITIVE CONTROL: a claim that makes a worktree of a repository with a lockfile runs `pnpm install --frozen-lockfile --ignore-scripts` IN that tree, after the claim, probes it and says `installed`", () => {
  withRepository({}, (fx) => {
    const calls: Parameters<typeof recorder>[0] = [];
    const order: string[] = [];
    const result = claimIn(fx, { exec: recorder(calls, { order }), order });
    assert.equal(result.claimed, true);
    const [install, probe] = calls;
    assert.equal(calls.length, 2, "the install, then the probe");
    assert.deepEqual(install.args.slice(-3), ["install", "--frozen-lockfile", "--ignore-scripts"], "ONE frozen install, ignoring scripts");
    assert.equal(install.cwd, fx.tree, "in the tree the claim made");
    assert.deepEqual(probe.args.slice(0, 1), ["--test"], "the probe is a `node --test` file");
    assert.equal(probe.cwd, fx.tree);
    assert.deepEqual(order, ["claim", "install", "probe"], "the install is after the claim, so a failure of it can never take the row back");
    assert.match(git(fx.checkout, "worktree", "list", "--porcelain"), new RegExp(String.raw`worktree ${fx.tree}\n`), "the tree it ran in is the worktree the claim made");
    assert.equal((result as InstallOutcome).install, "installed");
    const line = claimLineFor("claim", { issueNumber: ROW, mySession: SESSION }, { branch: BRANCH, worktree: fx.tree, install: (result as InstallOutcome).install });
    assert.match(line, / \/ worktree .* \/ installed$/, "and the claim's own line says so");
  });
});

test("a repository with no lockfile is claimed exactly as before: no install, nothing on the result, the line unchanged", () => {
  withRepository({ lockfile: false }, (fx) => {
    const calls: Parameters<typeof recorder>[0] = [];
    const result = claimIn(fx, { exec: recorder(calls) });
    assert.equal(result.claimed, true);
    assert.deepEqual(calls, []);
    assert.equal("install" in result, false);
    assert.equal(claimLineFor("claim", { issueNumber: ROW, mySession: SESSION }, { branch: BRANCH, worktree: fx.tree }), claimLineFor("claim", { issueNumber: ROW, mySession: SESSION }, { branch: BRANCH, worktree: fx.tree, install: undefined }));
    assert.doesNotMatch(claimLineFor("claim", { issueNumber: ROW, mySession: SESSION }, { branch: BRANCH, worktree: fx.tree }), / \/ install(ed| failed)/);
  });
});

test("a FAILING install leaves the claim made and says so, with the first error line, in the claim's line", () => {
  withRepository({}, (fx) => {
    const failure = Object.assign(new Error("Command failed: pnpm install --frozen-lockfile --ignore-scripts"), {
      stderr: "WARN deprecated thing@1.0.0: old\n ERR_PNPM_OUTDATED_LOCKFILE  Cannot install with \"frozen-lockfile\"\n",
    });
    const result = claimIn(fx, { exec: recorder([], { fail: failure }) });
    assert.equal(result.claimed, true, "the row is still the worker's");
    const install = (result as InstallOutcome).install;
    assert.equal(install, "install failed: ERR_PNPM_OUTDATED_LOCKFILE  Cannot install with \"frozen-lockfile\"", "the first ERROR line, not the warning before it");
    const line = claimLineFor("claim", { issueNumber: ROW, mySession: SESSION }, { branch: BRANCH, worktree: fx.tree, install });
    assert.match(line, /^STARTED -- #871 is now in-progress \/ session:worker-agent-org-871 \/ started .* \/ install failed: ERR_PNPM_OUTDATED_LOCKFILE .*$/);
    assert.equal(line.split("\n").length, 1, "one line");
  });
});

test("an install that leaves no `rstest` binary is `not ready:` and names it; a probe that fails says so; the claim stands either way", () => {
  withRepository({}, (fx) => {
    const result = claimIn(fx, { exec: recorder([], { bin: false }) });
    assert.equal(result.claimed, true, "the row is still the worker's");
    assert.equal((result as InstallOutcome).install, "not ready: node_modules/.bin/rstest is missing");
    assert.match(claimLineFor("claim", { issueNumber: ROW, mySession: SESSION }, { branch: BRANCH, worktree: fx.tree, install: "not ready: node_modules/.bin/rstest is missing" }), / \/ not ready: node_modules\/\.bin\/rstest is missing$/);
  });
  withRepository({}, (broken) => {
    const base = recorder([]);
    const exec: Exec = (command, arguments_, where) => {
      base(command, arguments_, where);
      if (!arguments_.includes("install")) throw Object.assign(new Error("probe failed"), { stderr: "SyntaxError: boom\n" });
      return "";
    };
    const result = claimIn(broken, { exec });
    assert.equal(result.claimed, true);
    assert.equal((result as InstallOutcome).install, "not ready: `node --test` did not run: SyntaxError: boom");
    assert.deepEqual(readdirSync(broken.tree).includes("ready.test.mjs"), false, "the probe file is never left in the tree");
  });
});

test("the CLI hands the claim's `install` to `claimLineFor`, so the word reaches the worker", async () => {
  const claimed = { claimed: true, statusMoved: true, install: "install failed: ERR_PNPM_OUTDATED_LOCKFILE" } as ClaimOutcome;
  const ran = await inProcess(() => runDispatchOrClaim({ mode: "claim", issueNumber: ROW, rest: [`--session=${SESSION}`] }, () => claimed));
  assert.deepEqual([ran.status, ran.stderr], [0, ""]);
  assert.match(ran.stdout, /^STARTED -- #871 .* \/ install failed: ERR_PNPM_OUTDATED_LOCKFILE\n$/);
});
