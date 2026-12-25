/**
 * The wake entry's release order, the argv the gate sends to row-claim, and the pruning of kept records by the wake entry and by git.
 */
import { afterEach, test } from "node:test";





import { mkdtempSync, rmSync, writeFileSync, chmodSync } from "node:fs";





import { execFileSync, spawnSync } from "node:child_process";





import { tmpdir } from "node:os";





import { join, basename } from "node:path";





import assert from "node:assert/strict";
import { claimStallsNow } from "../claim-stall-tick.ts";





import { performRelease, recoverableWork, pruneGoneKeptClaims, readKeptClaims, writeKeptClaims } from "../../wake/ci-class-and-spares.ts";





import { deliver, PRIMARY_CHECKOUT } from "../../wake/fyi-queue.ts";





import { ROW_CLAIM_FLAGS } from "../../row-claim.ts";





import { unknownFlags } from "../../lib/cli-flags.ts";





import { sandboxGitEnvironment } from "../../lib/git-env.ts";





import { moduleSource } from "../../lib/source-text-reads.ts";





import { INTERRUPTED_SETTLE_MS } from "../../claim-stall/stall-causes-and-claim-readings.ts";





import { fileURLToPath } from "node:url";





import { forgetActivation } from "../../plugins/active.ts";





import { hostFileWithoutStateDirectory } from "../../lib/undeclared-host-fixture.ts";
import type { ArgvRecord, ReleaseOptions, StallRecord } from "./wake-entry.test.types.ts";

const recordOf = (branch: string, worktree: string): StallRecord => ({ worktree, branch, from: "worker-1", at: NOW, why: "merged", dirty: 0, unpushed: 0 });





import { BRANCH, INTERRUPTED_LINE, KEPT, MIN, NOW, N_MIN, SPAWN_ORDER, STALL, claim, pane, releaseHost, row, spawnHost, tickWith } from "./claim-stalled-fixture.ts";







afterEach(() => forgetActivation());

/**
 * The release reads the row's labels before it closes anything, so the tests put stub `herdr` and `gh` on the child's PATH: nothing here may reach the real ones.
 */
const WAKE_ENTRY = fileURLToPath(new URL("../../wake.ts", import.meta.url));

function assertUnlandedReleaseIsAttention(directory: string) {
  const stub = join(directory, "herdr");
  writeFileSync(stub, `#!/bin/sh
case "$*" in
  *"workspace list"*) echo '{"result":{"workspaces":[{"label":"worker-7","workspace_id":"w1","agent_status":"idle"}]}}';;
  *"workspace close"*) echo "herdr: refused" >&2; exit 1;;
  *) echo '{}';;
esac
`);
  chmodSync(stub, 0o755);
  const ghStub = join(directory, "gh");
  writeFileSync(ghStub, `#!/bin/sh
echo '{"labels":[{"name":"in-progress"},{"name":"session:worker-7"}]}'
`);
  chmodSync(ghStub, 0o755);
  const release = { session: "worker-7", cause: "claim-stalled", subject: "row-2407", discriminator: "release-stalled", prompt: "RELEASE",
    causeKey: "worker-7/claim-stalled/row-2407/release-stalled",
    release: { row: 2407, session: "worker-7", why: "stalled", branch: null, worktree: null, idleMinutes: 250, nudgedAt: 1 } };
  const tick = (stdin: string) => spawnSync(process.execPath, [WAKE_ENTRY, `--ledger=${join(directory, "wake-ledger")}`, `--worktrees-dir=${directory}`], {
    input: stdin, encoding: "utf8", env: { ...process.env, HOME: directory, ATOMAUT_HOST: hostFileWithoutStateDirectory(), PATH: `${directory}:${process.env.PATH ?? ""}` } });
  const ran = tick(`${JSON.stringify(release)}\n`);
  assert.match(ran.stdout, /NOT RELEASED worker-7's workspace could not be closed/, ran.stdout + ran.stderr);
  assert.match(ran.stderr, /UNDELIVERED claim release not done -- worker-7's workspace could not be closed -- nothing was changed/);
  assert.equal(ran.status, 1, "the release did not land: ATTENTION, the same exit an order with nowhere to go gets");
  const quiet = tick("");
  assert.deepEqual([quiet.status, quiet.stdout], [0, ""]);
}

test("#2470 the wake ENTRY performs the gate's release order, and one that does NOT land is an ATTENTION exit with a line, never a quiet tick", () => {
  const directory = mkdtempSync(join(tmpdir(), "claim-stall-tick-"));
  try {
    assertUnlandedReleaseIsAttention(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("#2470 a release is REFUSED, before anything is closed, when the row no longer carries the holder's label (or the labels cannot be read)", () => {
  const gone = releaseHost({ labels: ["in-progress", "session:worker-9"], world: { unpushed: 1 } });
  const got = performRelease(STALL, gone.deps);
  assert.equal(got.released, false);
  assert.match(got.why, /`session:worker-7` is no longer on #2407 -- a stale order/);
  assert.deepEqual([gone.runs.some((a) => a.includes("close")), gone.decline(), gone.comments().length], [false, undefined, 0],
    "a stale order must not end whatever now runs under a REUSED address, and must not touch the row");
  const unreadable = releaseHost({ labels: null, world: { unpushed: 1 } });
  assert.match(performRelease(STALL, unreadable.deps).why, /could not read #2407's labels -- not released, retried next tick/);
  assert.equal(unreadable.runs.some((a) => a.includes("close")), false);
  assert.equal(performRelease(STALL, releaseHost({ world: { unpushed: 1 } }).deps).released, true, "CONTROL: the holder still holds it");
});

test("#2470 the release comment says the truth about the pool: a row that was NOT `ready` before the claim is not back in it", () => {
  const notReady = releaseHost({ wasNotReady: true, world: { unpushed: 1 } });
  assert.equal(performRelease(STALL, notReady.deps).released, true);
  assert.match(notReady.comment(), /NOT `ready` before it was claimed, so it is NOT back in the pool: `product-manager` promotes it again/);
  assert.equal(/back in the pool, and a fresh instance takes it/.test(notReady.comment()), false);
  const ready = releaseHost({ world: { unpushed: 1 } });
  performRelease(STALL, ready.deps);
  assert.match(ready.comment(), /back in the pool, and a fresh instance takes it/, "CONTROL: a row that was `ready` is");
});

test("#2470 a NUDGE is a plain prompt: it carries `resume`, and a standing seat is not `/clear`ed before it", () => {
  const { orders } = tickWith({ commit: null }, [claim(N_MIN + 200, { session: "worker-capture" })], { rows: [row(2407, ["in-progress", "session:worker-capture"])] });
  assert.equal(orders[0].resume, true);
  const sent: string[][] = [];
  deliver([orders[0] as never], { agents: [{ label: "worker-capture", status: "idle" }], roster: ["worker-capture"] }, { run: (commandArguments: string[]) => { sent.push(commandArguments); return ""; } });
  assert.equal(sent.some((a) => a.includes("/clear")), false, "a standing seat mid-build keeps the context the nudge is ABOUT");
  assert.equal(sent.filter((a) => a.includes("prompt")).length, 1);
});

test("#2470 with the open ROWS or the open PULL REQUESTS unread, NOTHING is evaluated and nothing is written (a refusal is not 'none open')", () => {
  const calls: string[] = [];
  const log: string[] = [];
  const dependencies = { tick: (() => { calls.push("tick"); return []; }) as never, merged: (() => { calls.push("merged"); return null; }) as never,
    elsewhere: (() => { calls.push("elsewhere"); return undefined; }) as never, log: (line: string) => { log.push(line); } };
  assert.deepEqual(claimStallsNow(null, [], { prs: [], ...dependencies }), []);
  assert.deepEqual(claimStallsNow([row(2407)], [], { prs: null, ...dependencies }), []);
  assert.deepEqual(calls, [], "neither the tick nor the merged-PR read ran");
  assert.match(log.join(""), /open rows could not be read.*open pull requests could not be read/s);
  claimStallsNow([row(2407)], [], { prs: [], ...dependencies });
  assert.deepEqual(calls, ["merged", "elsewhere", "tick"], "CONTROL: with both read, a claimed row asks for the merged list and the other repository's, and runs the tick");
  calls.length = 0;
  claimStallsNow([{ number: 1, labels: [] }], [], { prs: [], ...dependencies });
  assert.deepEqual(calls, ["tick"], "and a tick with nothing claimed pays for neither the merged-PR read nor the other repository's");
});

test("#2470 an EXPECTED hold (a blocked holder with work) is not said every tick; a read that could not be made is", () => {
  const expected = tickWith({ unpushed: 2 }, [claim(20)], { blockedBy: [2258] });
  assert.deepEqual(expected.orders, []);
  assert.equal(/HELD/.test(expected.log.join("")), false, "expected: silent");
  const unreadable = tickWith({ broken: 128 }, [claim(20)], { blockedBy: [2258] });
  assert.match(unreadable.log.join(""), /#2407 \(worker-7\) is HELD, not released: blocked, and the worktree could not be read/, "CONTROL: an unreadable worktree is said");
});

test("#2470 (9) a pane interrupted for LESS than the settle time is left alone (a person who pressed Esc is about to type); a settled one is resumed", () => {
  const agents = [{ label: "worker-7", status: "idle" }];
  const seen = (lastActive: number | null) => recoverableWork({ now: NOW, restartAt: null, actedRestart: null, agents, paneText: () => pane(INTERRUPTED_LINE),
    lastActive: () => lastActive, deliveries: () => [], moved: () => false, resentAt: {} }).interrupted;
  assert.deepEqual(seen(NOW - 2 * MIN), [], "silent for 2 minutes: a person may be typing");
  assert.deepEqual(seen(NOW - INTERRUPTED_SETTLE_MS + 1), [], "one millisecond short");
  assert.deepEqual(seen(NOW - INTERRUPTED_SETTLE_MS), ["worker-7"], "settled: resumed");
  assert.deepEqual(seen(null), [], "a session whose last activity cannot be established is left alone");
  assert.match(moduleSource("wake.ts"), /if you were stopped on purpose, say so on the row and stop/,
    "and the prompt itself tells a deliberately stopped session what to do");
});

test("#2841 every argv wake.ts sends to row-claim.ts passes row-claim's REAL flag guard, and the guard refuses one flag short of that", () => {
  const argvs: ArgvRecord[] = [];
  const release = (options: ReleaseOptions, from: string) => {
    const scene = releaseHost({ world: { dirty: [{ file: "a.mjs", ago: 900 }], unpushed: 2 } });
    performRelease({ ...STALL, ...(options.answer === undefined ? {} : { answer: options.answer }) }, scene.deps);
    argvs.push({ from, args: scene.decline()!.args.slice(1) });
  };
  release({}, "performRelease, gone worker, tree kept");
  release({ answer: "product-manager" }, "performRelease with --answer=");
  const adopt = spawnHost({ kept: KEPT });
  adopt.claimer.claim(SPAWN_ORDER, "worker-2407", {});
  argvs.push({ from: "spawnClaimer.claim --adopt=", args: adopt.claimArgs() });
  const fresh = spawnHost({ kept: null });
  fresh.claimer.claim(SPAWN_ORDER, "worker-2407", {});
  argvs.push({ from: "spawnClaimer.claim fresh", args: fresh.claimArgs() });
  const undone = spawnHost({ kept: KEPT, vanish: true });
  undone.claimer.claim(SPAWN_ORDER, "worker-2407", {});
  argvs.push({ from: "releaseClaim undo, adopted", args: undone.execs.find((execution) => execution.args[1] === "decline")!.args.slice(1) });

  assert.ok(argvs.some((a) => a.args.includes("--predecessor-gone")), "the population includes the flag this row is about");
  for (const { from, args } of argvs) {
    assert.deepEqual(unknownFlags(args.slice(1), ROW_CLAIM_FLAGS), [], `${from}: ${args.join(" ")}`);
  }
  const without = ROW_CLAIM_FLAGS.filter((f: string) => f !== "--predecessor-gone");
  const gone = argvs.find((a) => a.args.includes("--predecessor-gone"))!;
  assert.deepEqual(unknownFlags(gone.args.slice(1), without), ["--predecessor-gone"]);
});

test("#2864 the claim DROPS a kept record whose tree is gone and deletes its leftover branch with `-d` BEFORE claiming; a record whose tree exists is untouched", () => {
  const gone = spawnHost({ kept: KEPT, treeGone: true });
  gone.claimer.claim(SPAWN_ORDER, "worker-2407", {});
  const deletes = gone.execs.filter((execution) => execution.args[0] === "git" && execution.args[1] === "branch");
  assert.deepEqual(deletes.map((execution) => execution.args), [["git", "branch", "-d", BRANCH]], "`-d`, never `-D`, on the recorded branch");
  assert.ok(gone.execs.indexOf(deletes[0]) < gone.execs.findIndex((execution) => execution.args[1] === "claim"), "before the claim that would refuse over it");
  const kept = spawnHost({ kept: KEPT });
  kept.claimer.claim(SPAWN_ORDER, "worker-2407", {});
  assert.equal(kept.execs.some((execution) => execution.args[0] === "git" && execution.args[1] === "branch"), false);
});

function assertRefusedBranchRecordIsDropped(scratch: ReturnType<typeof keptScratch>) {
  writeKeptClaims(scratch.keptPath, { 8: scratch.record("agent/unmerged-8", join(scratch.root, "gone")) });
  pruneGoneKeptClaims(scratch.keptPath, { primary: scratch.root, env: {} });
  assert.deepEqual(readKeptClaims(scratch.keptPath), {});
  assert.ok(scratch.branches().includes("agent/unmerged-8"));
}

function assertPrunedRecordsAreDropped(scratch: ReturnType<typeof keptScratch>) {
  const live = join(scratch.root, "live-tree");
  const records = {
    9: scratch.record("agent/merged-9", join(scratch.root, "gone-a")),
    8: scratch.record("agent/unmerged-8", join(scratch.root, "gone-b")),
    7: scratch.record("agent/live-7", live),
  };
  writeFileSync(scratch.keptPath, JSON.stringify(records));
  execFileSync("mkdir", [live]);
  const lines = pruneGoneKeptClaims(scratch.keptPath, { primary: scratch.root, env: {} });
  assert.deepEqual(Object.keys(readKeptClaims(scratch.keptPath)), ["7"], "exactly the records whose trees are gone are dropped");
  assert.deepEqual(scratch.branches().toSorted((a, b) => a.localeCompare(b)), ["agent/unmerged-8", "main"], "the merged branch is deleted; the unmerged one is NEVER deleted");
  assert.equal(lines.length, 2);
  assert.match(lines.find((line) => line.includes("#9")) ?? "", /deleted its merged branch agent\/merged-9/);
  assert.match(lines.find((line) => line.includes("#8")) ?? "", /left the branch agent\/unmerged-8/);
  assert.deepEqual(pruneGoneKeptClaims(scratch.keptPath, { primary: scratch.root, env: {} }), []);
  assert.deepEqual(Object.keys(readKeptClaims(scratch.keptPath)), ["7"]);
}

/** A scratch `origin`/primary pair: `main` published, plus one local branch that is MERGED into main and one holding a commit nowhere else. */
function keptScratch() {
  const root = mkdtempSync(join(tmpdir(), "a11y-2864-"));
  const git = initRepositoryWithMergedBranch(root);
  git("checkout", "-q", "-b", "agent/unmerged-8");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "work only here");
  git("checkout", "-q", "main");
  const keptPath = join(root, "kept-claims.json");
  const branches = () => git("branch", "--format=%(refname:short)").split("\n").filter(Boolean);
  return { root, keptPath, git, record: recordOf, branches };
}

/** A repository at `directory` on `main` with one commit, and `agent/merged-9` branched from it, so the branch is merged. Returns the git runner for it. */
function initRepositoryWithMergedBranch(directory: string) {
  const git = (...commandArguments: string[]) => execFileSync("git", ["-C", directory, ...commandArguments], { env: sandboxGitEnvironment(), encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "base");
  git("branch", "agent/merged-9");
  return git;
}


test("#2864 pruneGoneKeptClaims over a REAL repo: a gone tree's record goes and its MERGED branch with it; an UNMERGED branch stays and is named; an existing tree's record is untouched", () => {
  const scratch = keptScratch();
  try {
    assertPrunedRecordsAreDropped(scratch);
  } finally { rmSync(scratch.root, { recursive: true, force: true }); }
});


test("#2864 a record is dropped even when git REFUSES the branch, so the refusal that follows is the claim's own and names the branch", () => {
  const scratch = keptScratch();
  try {
    assertRefusedBranchRecordIsDropped(scratch);
  } finally { rmSync(scratch.root, { recursive: true, force: true }); }
});

function assertQuietTickPrunesGoneRecord(directory: string) {
  const primary = join(directory, basename(PRIMARY_CHECKOUT));
  execFileSync("mkdir", [primary]);
  const git = initRepositoryWithMergedBranch(primary);
  const live = join(directory, "live-tree");
  execFileSync("mkdir", [live]);
  const keptPath = join(directory, "kept-claims.json");
  const records = { 9: recordOf("agent/merged-9", join(directory, "gone")), 7: recordOf("agent/live-7", live) };
  writeFileSync(keptPath, JSON.stringify(records));
  const tick = () => spawnSync(process.execPath, [WAKE_ENTRY, `--ledger=${join(directory, "wake-ledger")}`, `--worktrees-dir=${directory}`], {
    input: "", encoding: "utf8", env: { ...process.env, HOME: directory, ATOMAUT_HOST: hostFileWithoutStateDirectory(), PATH: process.env.PATH ?? "" } });
  const ran = tick();
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  assert.match(ran.stdout, /DROPPED the kept record .*deleted its merged branch agent\/merged-9 \(#9\)/);
  assert.deepEqual(Object.keys(readKeptClaims(keptPath)), ["7"]);
  assert.equal(git("branch", "--list", "agent/merged-9").trim(), "", "the merged leftover branch went with it");
  const again = tick();
  assert.deepEqual([again.status, again.stdout], [0, ""]);
}

test("#2864 the wake ENTRY prunes a gone tree's kept record on a QUIET tick -- empty stdin, nothing queued -- and a record whose tree exists survives it", () => {
  const directory = mkdtempSync(join(tmpdir(), "a11y-2864-tick-"));
  try {
    assertQuietTickPrunesGoneRecord(directory);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
