// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the only programs are the real `git` and the wake entry over an empty order list; nothing reaches `gh` or `herdr`
/** What `wake-entry.test.ts` cannot answer for: git's own deleting and keeping of a branch, and the wake entry reading a real, empty standard input. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pruneGoneKeptClaims, readKeptClaims } from "../../wake/ci-class-and-spares.ts";
import { PRIMARY_CHECKOUT } from "../../wake/fyi-queue.ts";
import { hostFileWithoutStateDir } from "../../lib/undeclared-host-fixture.ts";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { NOW } from "./claim-stalled-fixture.ts";
import { initRepoWithMergedBranch, keptScratch } from "./wake-entry.test.support.ts";

const WAKE_ENTRY = fileURLToPath(new URL("../../wake.ts", import.meta.url));

function assertPrunedRecordsAreDropped(scratch: ReturnType<typeof keptScratch>) {
  const live = join(scratch.root, "live-tree");
  writeFileSync(scratch.keptPath, JSON.stringify({
    9: scratch.record("agent/merged-9", join(scratch.root, "gone-a")),
    8: scratch.record("agent/unmerged-8", join(scratch.root, "gone-b")),
    7: scratch.record("agent/live-7", live),
  }));
  execFileSync("mkdir", [live]);
  const lines = pruneGoneKeptClaims(scratch.keptPath, { primary: scratch.root, env: {} });
  assert.deepEqual(Object.keys(readKeptClaims(scratch.keptPath)), ["7"], "exactly the records whose trees are gone are dropped");
  assert.deepEqual(scratch.branches().sort(), ["agent/unmerged-8", "main"], "the merged branch is deleted; the unmerged one is NEVER deleted");
  assert.equal(lines.length, 2);
  assert.match(lines.find((line) => line.includes("#9")) ?? "", /deleted its merged branch agent\/merged-9/);
  assert.match(lines.find((line) => line.includes("#8")) ?? "", /left the branch agent\/unmerged-8/);
  assert.deepEqual(pruneGoneKeptClaims(scratch.keptPath, { primary: scratch.root, env: {} }), []);
  assert.deepEqual(Object.keys(readKeptClaims(scratch.keptPath)), ["7"]);
}

test("#2864 pruneGoneKeptClaims over a REAL repo: a gone tree's record goes and its MERGED branch with it; an UNMERGED branch stays and is named; an existing tree's record is untouched", () => {
  assertPrunedRecordsAreDropped(keptScratch());
});

function assertQuietTickPrunesGoneRecord(dir: string) {
  const primary = join(dir, basename(PRIMARY_CHECKOUT));
  execFileSync("mkdir", [primary]);
  const git = initRepoWithMergedBranch(primary);
  const live = join(dir, "live-tree");
  execFileSync("mkdir", [live]);
  const record = (branch: string, worktree: string) => ({ worktree, branch, from: "worker-1", at: NOW, why: "merged", dirty: 0, unpushed: 0 });
  writeFileSync(join(dir, "kept-claims.json"), JSON.stringify({ 9: record("agent/merged-9", join(dir, "gone")), 7: record("agent/live-7", live) }));
  const tick = () => spawnSync(process.execPath, [WAKE_ENTRY, `--ledger=${join(dir, "wake-ledger")}`, `--worktrees-dir=${dir}`], {
    input: "", encoding: "utf8", env: { ...process.env, HOME: dir, ATOMAUT_HOST: hostFileWithoutStateDir(), PATH: process.env.PATH ?? "" } });
  const ran = tick();
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  assert.match(ran.stdout, /DROPPED the kept record .*deleted its merged branch agent\/merged-9 \(#9\)/);
  assert.deepEqual(Object.keys(readKeptClaims(join(dir, "kept-claims.json"))), ["7"]);
  assert.equal(git("branch", "--list", "agent/merged-9").trim(), "", "the merged leftover branch went with it");
  const again = tick();
  assert.deepEqual([again.status, again.stdout], [0, ""]);
}

test("#2864 the wake ENTRY prunes a gone tree's kept record on a QUIET tick -- empty stdin, nothing queued -- and a record whose tree exists survives it", () => {
  assertQuietTickPrunesGoneRecord(tmpDir("a11y-2864-tick-"));
});
