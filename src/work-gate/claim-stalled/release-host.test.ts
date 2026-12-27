/**
 * A release performed end to end over a recording host: the workspace, the decline, the comment, and the spawn of a respawn into a kept tree.
 */
import { afterEach, test } from "node:test";





import assert from "node:assert/strict";
import { performRelease } from "../../wake/ci-class-and-spares/claim-releases.ts";





import { consecutiveClean, drainInForce, isReleaseLine, cyclesReport } from "../../wake/release-line-and-seats/drain-and-cycle-count.ts";





import { spawnedPrompt } from "../../ticket-mode/seat-prompt/delivered-text.ts";





import { declineRow } from "../../row-claim-program.ts";





import { forgetActivation } from "../../plugins/active.ts";





import { BRANCH, KEPT, NOOP_RECORD_GONE, NOW, NO_STATUS, RECORD, SPAWN_ORDER, STALL, WT, releaseBoard, releaseHost, spawnHost } from "./claim-stalled-fixture.ts";
import type { World } from "./claim-stalled-fixture.types.ts";
import type { ClaimedWorktree } from "./release-host.test.types.ts";







afterEach(() => forgetActivation());

test("#2470 (10) `decline --answer=<session>` releases to that session's `answer:` label, NOT to `ready`, and refuses to be a finding too", () => {
  const board = releaseBoard();
  const done = declineRow(2416, "worker-7", { run: board.run as never, fetchComments: () => RECORD, moveStatus: NO_STATUS as never,
    keepWorktree: true, answer: "product-manager", recordGone: NOOP_RECORD_GONE });
  assert.equal(done.declined, true);
  assert.deepEqual(board.edits()[0].added, ["answer:product-manager", "backlog"], "the row was `ready` before the claim, and is NOT returned to the pool: the work merged");
  const control = releaseBoard();
  declineRow(2416, "worker-7", { run: control.run as never, fetchComments: () => RECORD, moveStatus: NO_STATUS as never, keepWorktree: true,
    recordGone: NOOP_RECORD_GONE });
  assert.deepEqual(control.edits()[0].added, ["ready"], "CONTROL: the same release without --answer restores `ready`");
  const both = declineRow(2416, "worker-7", { run: releaseBoard().run as never, fetchComments: () => RECORD, blockedReason: "x", answer: "product-manager" });
  assert.equal(both.declined, false);
});

test("#2470 (4) a stalled release ENDS the spare's workspace, declines the claim AS THE HOLDER keeping the tree, comments, records and writes ONE line", () => {
  const scene = releaseHost({ world: { dirty: [{ file: "a.mjs", ago: 900 }], unpushed: 2 } });
  const got = performRelease(STALL, scene.deps);
  assert.equal(got.released, true, JSON.stringify(got));
  assert.equal(got.gone, true, "#3568: and it SAYS the workspace is closed, so the tick does not send an order to the seat it just ended");
  const closeAt = scene.runs.findIndex((a) => a.includes("close"));
  assert.deepEqual(scene.runs[closeAt], ["--session", "org", "workspace", "close", "w0"], "the instance is ended so a fresh one takes the row");
  const decline = scene.decline()!;
  assert.deepEqual(decline.args.slice(1), ["decline", "2407", "--session=worker-7", "--keep-worktree", "--predecessor-gone"],
    "as the holder, and the tree is KEPT; #2748: the workspace was actually CLOSED above, so the release may attest the predecessor gone");
  assert.match(decline.cwd, /\/role-worker-7$/, "from the holder's own launch worktree, which launchGate accepts");
  assert.ok(scene.execs.includes(decline) && closeAt !== -1, "and the close came first, so nothing the instance does can race the read");
  assert.match(scene.comment(), /Claim released by the gate \(#2470\).*`worker-7`.*nothing on this row moved for 250 minutes.*KEPT/s);
  assert.match(scene.comment(), /2 commit\(s\) not on any remote/);
  assert.deepEqual(scene.kept[2407], { worktree: WT, branch: BRANCH, from: "worker-7", at: NOW, why: "stalled", dirty: 1, unpushed: 2 });
  assert.equal(scene.cycles.length, 1);
  assert.deepEqual([scene.cycles[0].role, scene.cycles[0].row, scene.cycles[0].released, scene.cycles[0].clean], ["worker-7", 2407, "stalled", false]);
  assert.deepEqual(scene.dropped, ["worker-7"], "and the registry entry goes, so the next spawn for the address is not read as one that left without the teardown");
});

test("agent-org#743 (row 1152) a stalled release after three unanswered nudges NAMES them and says the pull request is left open; without `nudges` the sentence is today's", () => {
  const nudged = releaseHost({ world: { dirty: [{ file: "a.mjs", ago: 900 }], unpushed: 2 } });
  assert.equal(performRelease({ ...STALL, nudges: 3, openPrs: [9] }, nudged.deps).released, true);
  assert.match(nudged.comment(), /3 nudges went unanswered \(the branch gained no commit and no head moved after any of them\), and the pull request is left open as it is/);
  assert.equal(nudged.comment().includes("the nudge was not answered"), false, "the nudged reading does not also say the one-nudge sentence");

  const plain = releaseHost({ world: { dirty: [{ file: "a.mjs", ago: 900 }], unpushed: 2 } });
  assert.equal(performRelease(STALL, plain.deps).released, true);
  assert.ok(plain.comment().includes("nothing on this row moved for 250 minutes (no commit, push, pull request, changed file or row comment) and the nudge was not answered"),
    `control: a request with no nudges reads today's sentence byte for byte: ${plain.comment()}`);
  assert.equal(plain.comment().includes("went unanswered"), false);
});

test("#2470 (7) a tree with NOTHING in it is not kept (and its empty branch is deleted, or the respawn's claim would refuse over it)", () => {
  const scene = releaseHost({ world: {} });
  assert.equal(performRelease(STALL, scene.deps).released, true);
  assert.deepEqual(scene.decline()!.args.slice(1), ["decline", "2407", "--session=worker-7"], "no --keep-worktree: `decline` removes the empty tree itself");
  assert.equal(scene.kept[2407], undefined);
  assert.ok(scene.fakeHost.calls.some((c) => c.endsWith(`branch -d ${BRANCH}`)), "`-d`, never `-D`");
  assert.equal(scene.fakeHost.calls.some((c) => c.includes("branch -D")), false);
  const pushed = releaseHost({ world: { originRef: true } });
  performRelease(STALL, pushed.deps);
  assert.ok(pushed.decline()!.args.includes("--keep-worktree"));
  assert.ok(pushed.kept[2407] !== undefined);
  assert.match(pushed.comment(), /row-branch-unshipped.*holds it for `product-manager`/s, "and the comment says the row is HELD, not simply back in the pool");
  assert.match(scene.comment(), /back in the pool, and a fresh instance takes it/, "CONTROL: a local-only tree is offered at once");
});

test("#2470 (6) a claim by a role that is NOT a spare is released and NEVER ended: the standing engineers and the decision-holders keep their process", () => {
  const holdsRow = ["in-progress", "session:worker-capture"];
  const scene = releaseHost({ spare: false, agents: [{ label: "worker-capture", status: "working" }], world: { unpushed: 1 }, labels: holdsRow });
  const got = performRelease({ ...STALL, session: "worker-capture" }, scene.deps);
  assert.equal(got.released, true);
  assert.equal(got.gone, false, "#3568: nothing was closed, so the seat is still one an order may be sent to");
  assert.equal(scene.runs.some((a) => a.includes("close")), false, "no workspace is closed");
  assert.equal(scene.cycles.length, 0, "and no cycle line: it is not an instance's ending");
  assert.deepEqual(scene.dropped, []);
  assert.ok(scene.decline()!.args.includes("--session=worker-capture"), "only the CLAIM is released");
  assert.equal(scene.decline()!.args.includes("--predecessor-gone"), false,
    "#2748 (reviewer-2754's second verdict): worker-capture's process was never closed, so this release must NOT attest it is gone");
  const spare = releaseHost({ agents: [{ label: "worker-capture", status: "working" }], world: { unpushed: 1 }, labels: holdsRow });
  performRelease({ ...STALL, session: "worker-capture" }, spare.deps);
  assert.equal(spare.runs.some((a) => a.includes("close")), true, "a spare IS ended, whatever it is doing -- its claim is gone and nothing it does now matters");
});

test("#2470 (5) a stall release does NOT lift the #2324 drain, and neither counts toward nor resets #1950's run: decided, and pinned", () => {
  const clean = { role: "a", row: 1, at: 1, clean: true, rows: [1], why: "closed" };
  const release = { role: "b", row: 2, at: 2, clean: false, rows: [2], why: "released", released: "stalled" as const };
  const failure = { role: "c", row: 3, at: 3, clean: false, rows: [3], why: "left work behind" };
  assert.equal(isReleaseLine(release), true);
  assert.equal(drainInForce([clean, release]), true, "the standing engineers do NOT resume claiming because one instance stalled");
  assert.equal(drainInForce([clean, failure]), false, "CONTROL: a real failed cycle DOES lift it, by the rule that always did");
  assert.equal(drainInForce([clean, failure, release]), false, "a release after a failure does not put the drain back either: the newest CYCLE decides");
  assert.equal(drainInForce([release]), true, "a ledger of only releases is a ledger where nothing has failed");
  assert.equal(consecutiveClean([clean, release, clean]).run, 2, "a release neither ends the run nor is one of it");
  assert.equal(consecutiveClean([clean, failure, clean]).run, 1, "CONTROL: a failure does end it");
  assert.match(cyclesReport([clean, release], []).stdout, /release lines counted for nothing \(claims the gate took back, #2470\): 1/);
  const scene = releaseHost({ world: { unpushed: 1 } });
  performRelease(STALL, scene.deps);
  assert.equal(isReleaseLine(scene.cycles[0]), true);
});

test("#2470 (8/10) a blocked or merged release is REFUSED, before any write, when the holder now holds work; a stalled one keeps it", () => {
  const dirty: World = { dirty: [{ file: "a.mjs", ago: 1 }] };
  function assertRefusedWhileHolderHoldsWork(why: "blocked" | "merged") {
    const scene = releaseHost({ world: dirty });
    const got = performRelease({ ...STALL, why, edges: [2258], mergedPr: 2497, answer: "product-manager" }, scene.deps);
    assert.equal(got.released, false, why);
    assert.match(got.why, /holds work/);
    assert.deepEqual([scene.runs.some((a) => a.includes("close")), scene.decline(), scene.comments().length], [false, undefined, 0], "nothing was changed");
  }

  for (const why of ["blocked", "merged"] as const) {
    assertRefusedWhileHolderHoldsWork(why);
  }
  const stalled = releaseHost({ world: dirty });
  assert.equal(performRelease(STALL, stalled.deps).released, true, "CONTROL: a STALLED release is the one that KEEPS what it finds");
});

test("#2747 a GONE release is NOT refused when the holder holds work -- unlike blocked/merged, it behaves exactly like stalled -- and its workspace is already absent so nothing is closed", () => {
  const dirty: World = { dirty: [{ file: "a.mjs", ago: 1 }] };
  const scene = releaseHost({ world: dirty, agents: [] });
  const got = performRelease({ ...STALL, why: "gone", idleMinutes: null, nudgedAt: null }, scene.deps);
  assert.equal(got.released, true, JSON.stringify(got));
  assert.equal(scene.runs.some((a) => a.includes("close")), false, "already absent from herdr's own listing (that is the whole reason) -- nothing left to close");
  assert.deepEqual(scene.decline()!.args.slice(1), ["decline", "2407", "--session=worker-7", "--keep-worktree", "--predecessor-gone"],
    "dirty work is KEPT, exactly like a stalled release; #2748: herdr's own listing has no record of the session at all, which is "
    + "the strongest of the two confirmed-gone readings, so the release may attest it");
  assert.match(scene.comment(), /worker-7` no longer exists in herdr's own workspace listing \(#2747\), not merely quiet/);
});

test("#3048 a GONE release with an open PR is HELD for `product-manager`: `--answer` rides the decline, NOT `ready`, and the comment names the PR", () => {
  const scene = releaseHost({ world: { unpushed: 2 }, agents: [] });
  const got = performRelease({ ...STALL, why: "gone", idleMinutes: null, nudgedAt: null, openPrs: [3044], answer: "product-manager" }, scene.deps);
  assert.equal(got.released, true, JSON.stringify(got));
  assert.deepEqual(scene.decline()!.args.slice(1), ["decline", "2407", "--session=worker-7", "--keep-worktree", "--predecessor-gone", "--answer=product-manager"],
    "the claim labels come off, the worktree stays, and the row goes to `answer:product-manager` -- `decline` then does not restore `ready`");
  assert.match(scene.comment(), /#3044 is OPEN/);
  assert.match(scene.comment(), /NOT back in the pool.*`answer:product-manager` is set.*adopt it.*close it and re-promote/s);
  assert.doesNotMatch(scene.comment(), /was NOT `ready` before it was claimed/, "a row that WAS ready must not be told it was not");
  assert.doesNotMatch(scene.comment(), /fresh instance takes it/);
  const control = releaseHost({ world: { unpushed: 2 }, agents: [] });
  performRelease({ ...STALL, why: "gone", idleMinutes: null, nudgedAt: null }, control.deps);
  assert.equal(control.decline()!.args.some((a) => a.startsWith("--answer")), false, "CONTROL: a gone claim with no PR is declined WITHOUT it, and goes back to the pool");
  assert.match(control.comment(), /back in the pool/);
});

test("#2470 (10) a merged release sets the answer at the merge (`--answer`), says which PR merged, and ends the instance", () => {
  const scene = releaseHost({ world: {} });
  const got = performRelease({ ...STALL, why: "merged", mergedPr: 2497, answer: "product-manager", idleMinutes: null, nudgedAt: null }, scene.deps);
  assert.equal(got.released, true);
  assert.deepEqual(scene.decline()!.args.slice(1), ["decline", "2407", "--session=worker-7", "--answer=product-manager"]);
  assert.match(scene.comment(), /#2497 MERGED and this row stayed open.*`answer:product-manager` is set/s);
  assert.equal(scene.runs.some((a) => a.includes("close")), true);
  assert.equal(scene.cycles[0].released, "merged");
});

test("#2470 a release is RECOVERABLE at every step: a workspace that will not close changes nothing, and a decline that fails leaves no line and retries", () => {
  const stuck = releaseHost({ closeFails: true, world: { unpushed: 1 } });
  const first = performRelease(STALL, stuck.deps);
  assert.equal(first.released, false);
  assert.deepEqual([stuck.decline(), stuck.cycles.length, stuck.comments().length], [undefined, 0, 0], "a close that failed aborts with nothing changed");

  const declined = releaseHost({ declineStatus: 1, world: { unpushed: 1 } });
  assert.equal(performRelease(STALL, declined.deps).released, false);
  assert.deepEqual([declined.cycles.length, declined.comments().length, Object.keys(declined.kept).length], [0, 0, 0]);
  const retry = releaseHost({ agents: [], world: { unpushed: 1 } });
  assert.equal(performRelease(STALL, retry.deps).released, true);
  assert.equal(retry.runs.some((a) => a.includes("close")), false, "already gone");
  assert.equal(retry.cycles.length, 1);
});

test("#2470 (7b) the respawn's claim ADOPTS the kept tree: it names the holder, the branch and the path, and the tree is where the pane starts", () => {
  const scene = spawnHost({ kept: KEPT });
  const got = scene.claimer.claim(SPAWN_ORDER, "worker-2407", {});
  assert.ok(!("refusal" in got), JSON.stringify(got));
  assert.deepEqual(scene.claimArgs(), ["claim", "2407", "--session=worker-2407", `--branch=${BRANCH}`, `--worktree=${WT}`, "--adopt=worker-7"]);
  assert.equal((got as ClaimedWorktree).worktree, WT, "the pane opens in the kept tree, not in a fresh `wt-2407`");
  assert.deepEqual(scene.forgotten, [2407], "and the record is dropped once it has been used");
  assert.equal(scene.execs.some((execution) => execution.args.join(" ").includes("worktree add") && execution.args[3]?.endsWith("wt-2407")), false, "it created NOTHING");
  const fresh = spawnHost({});
  fresh.claimer.claim(SPAWN_ORDER, "worker-2407", {});
  assert.deepEqual(fresh.claimArgs(), ["claim", "2407", "--session=worker-2407", "--branch=agent/one-instance-one-row-2407", "--worktree=../wt-2407"]);
  assert.deepEqual(fresh.forgotten, []);
});

test("#2470 (7b) a kept record whose tree is GONE falls back to a fresh claim, and a refused adoption is a refusal that keeps the tree", () => {
  const gone = spawnHost({ kept: KEPT, treeGone: true });
  gone.claimer.claim(SPAWN_ORDER, "worker-2407", {});
  assert.deepEqual(gone.claimArgs(), ["claim", "2407", "--session=worker-2407", "--branch=agent/one-instance-one-row-2407", "--worktree=../wt-2407"],
    "a record naming a path that no longer exists must not send the claim to adopt nothing");
  assert.deepEqual(gone.forgotten, [2407], "and the stale record is DROPPED (#2864), not left to be read again next tick");
  const refused = spawnHost({ kept: KEPT, claimStatus: 1 });
  const got = refused.claimer.claim(SPAWN_ORDER, "worker-2407", {});
  assert.ok("refusal" in got);
  assert.equal(refused.execs.some((execution) => execution.args[1] === "decline"), false, "a claim that did not land has nothing to undo, and so removes nothing");
  const vanishes = spawnHost({ kept: KEPT, vanish: true });
  assert.ok("refusal" in vanishes.claimer.claim(SPAWN_ORDER, "worker-2407", {}));
  const undo = vanishes.execs.find((execution) => execution.args[1] === "decline");
  assert.ok(undo !== undefined && undo.args.includes("--keep-worktree"), "the undo of an ADOPTED claim keeps the tree");
  const own = spawnHost({ vanish: true });
  own.claimer.claim(SPAWN_ORDER, "worker-2407", {});
  assert.deepEqual(own.execs.find((execution) => execution.args[1] === "decline")?.args.slice(1), ["decline", "2407", "--session=worker-2407"]);
});

test("#2470 (7b) the prompt a respawn into a kept tree gets says the tree is NOT empty, and by whose work; a fresh spawn's prompt is unchanged", () => {
  const adopted = spawnedPrompt({ title: "t" }, { row: 2407, branch: BRANCH, worktree: WT, launchDir: "/x", adopted: { from: "worker-7", dirty: 3, unpushed: 2 } });
  assert.match(adopted, /THIS WORKTREE IS NOT EMPTY.*`worker-7`'s.*3 changed file\(s\) and 2 commit\(s\) that exist nowhere else/s);
  assert.match(adopted, /git log origin\/main\.\.HEAD/);
  const fresh = spawnedPrompt({ title: "t" }, { row: 2407, branch: BRANCH, worktree: WT, launchDir: "/x" });
  assert.equal(fresh.includes("NOT EMPTY"), false, "the control: without an adoption the sentence is not there");
  assert.equal(adopted.startsWith(fresh), true, "and it is an ADDITION to the ordinary prompt, not a replacement of it");
});
