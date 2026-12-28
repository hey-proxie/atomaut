/**
 * a11ign/agent-org#859: AN ACCEPTANCE RUNS IN THE CLAIMED WORKTREE -- the decisions, over what git and bash would answer. The runner run for real is in `acceptance-runs-in-worktree.e2e.test.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { acceptanceTree, rewriteLeadingCd, runAcceptanceCommand } from "../../acceptance-commands/suite-and-checkout-commands/acceptance-command-runner.ts";
import type { Directories, RanCommand } from "./acceptance-runs-in-worktree.types.ts";

const PRIMARY = "/r/agent-org";
const WORKTREE = "/r/wt-1";

test("rewriteLeadingCd is a pure function of the command and the two checkouts", () => {
  const primaryRoot = "/r/agent-org";
  const worktreeRoot = "/r/wt-1";
  assert.equal(rewriteLeadingCd("cd /r/agent-org && node --test a.ts", primaryRoot, worktreeRoot)?.command, "cd . && node --test a.ts");
  assert.equal(rewriteLeadingCd("cd /r/agent-org/ && x", primaryRoot, worktreeRoot)?.command, "cd . && x");
  assert.equal(rewriteLeadingCd("  cd '/r/agent-org/src' && x", primaryRoot, worktreeRoot)?.command, "  cd './src' && x");
  assert.equal(rewriteLeadingCd("bash -c 'cd /r/agent-org && x'", primaryRoot, worktreeRoot)?.command, "bash -c 'cd . && x'");
  assert.equal(rewriteLeadingCd("cd /r/agent-org-2 && x", primaryRoot, worktreeRoot), null);
  assert.equal(rewriteLeadingCd("cd /r && x", primaryRoot, worktreeRoot), null);
  assert.equal(rewriteLeadingCd("x && cd /r/agent-org && y", primaryRoot, worktreeRoot), null);
  assert.equal(rewriteLeadingCd("cd /r/agent-org && x", primaryRoot, primaryRoot), null);
});

/**
 * What the runner did with `command`, started in `cwd` of a checkout git answers `directories` for.
 * @param command the command the runner is given
 * @param directories what git answers for the trees of the checkout
 * @param cwd the folder the command is started in
 */
function ran(command: string, directories: Directories, cwd = `${WORKTREE}/sub`): RanCommand {
  const runs: [string, string][] = [];
  const status = runAcceptanceCommand(command, { cwd, acts: { dirsOf: directories, exitStatus: (run, { cwd: where }) => { runs.push([run, where]); return 7; } } });
  return { status, runs };
}

const linked = (): readonly string[] => [WORKTREE, `${PRIMARY}/.git`];

test("the command runs at the worktree's top level, a leading `cd` into the primary checkout pointed at it, and its status is the runner's", () => {
  assert.deepEqual(ran(`cd ${PRIMARY} && pwd`, linked), { status: 7, runs: [["cd . && pwd", WORKTREE]] });
  assert.deepEqual(ran("pwd", linked), { status: 7, runs: [["pwd", WORKTREE]] });
});

const unknown = (): never => { throw new Error("fatal: not a git repository"); };

test("where git cannot name a tree, the command runs as written, where the process was started", () => {
  assert.deepEqual(ran(`cd ${PRIMARY} && pwd`, unknown, "/anywhere"), { status: 7, runs: [[`cd ${PRIMARY} && pwd`, "/anywhere"]] });
});

test("the primary checkout is the parent of the common `.git`; a bare or separate git directory names none", () => {
  assert.deepEqual(acceptanceTree("/x", linked), { worktree: WORKTREE, primary: PRIMARY });
  assert.deepEqual(acceptanceTree("/x", () => [WORKTREE, "/r/agent-org.git"]), { worktree: WORKTREE, primary: null });
  assert.equal(acceptanceTree("/x", () => [""]), null);
});
