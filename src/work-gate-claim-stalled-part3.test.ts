/**
 * Split out of `src/work-gate-claim-stalled.test.ts` (part 3) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { afterEach, test } from "node:test";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { performRelease } from "./wake/ci-class-and-spares.ts";
import {
  consecutiveClean, drainInForce, isReleaseLine, cyclesReport,
} from "./wake/release-line-and-seats.ts";
import {
  claimRecordComment, declineRow, claimWithWorktree, implicitAdoptSession, worktreeCleanliness,
  predecessorGoneReading, recordPredecessorGone, adoptFor,
} from "./row-claim.ts";
import { forgetActivation } from "./plugins/active.ts";

import {
  BRANCH, CLEAN_BRANCH, KEPT, NOOP_RECORD_GONE, NOW, NO_STATUS, RECORD, SPAWN_ORDER, STALL, WT,
  releaseBoard, releaseHost, scratchRun, scratchTree, spawnHost,
} from "./work-gate-claim-stalled.test.support.ts";
import type { World } from "./work-gate-claim-stalled.test.support.ts";

afterEach(() => forgetActivation());

test("#2748 a `--keep-worktree` decline writes the record `adoptFor` reads back -- the real path, end to end, not a fake `predecessorGone`", () => {
  const dir = mkdtempSync(join(tmpdir(), "a11y-2748-decline-"));
  const ledgerPath = join(dir, "wake-ledger");
  try {
    const board = releaseBoard(["in-progress", "session:worker-2623", "started", "was-ready"]);
    const declined = declineRow(2416, "worker-2623", {
      run: board.run as never, moveStatus: NO_STATUS as never,
      fetchComments: () => [claimRecordComment({ session: "worker-2623", branch: BRANCH, worktree: WT })],
      keepWorktree: true, predecessorGone: true,
      removeWorktree: (() => { throw new Error("must not be called with keepWorktree"); }) as never,
      recordGone: (session: string) => recordPredecessorGone(session, { ledgerPath }),
    });
    assert.equal(declined.declined, true);
    const adopt = implicitAdoptSession({ worktree: WT, mySession: "worker-2623", exists: () => true, owner: () => "worker-2623",
      predecessorGone: (session: string) => predecessorGoneReading(session, { ledgerPath }) });
    assert.equal(adopt, "worker-2623",
      "the ordinary respawn's implicit adopt fires from the RECORD the manual decline actually wrote, not a test double");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#2748 reviewer-2754's second verdict: a `--keep-worktree` decline WITHOUT `--predecessor-gone` never writes the record -- a live session's own release is not proof of death", () => {
  const dir = mkdtempSync(join(tmpdir(), "a11y-2748-live-decline-"));
  const ledgerPath = join(dir, "wake-ledger");
  try {
    const board = releaseBoard(["in-progress", "session:worker-2623", "started", "was-ready"]);
    const declined = declineRow(2416, "worker-2623", {
      run: board.run as never, moveStatus: NO_STATUS as never,
      fetchComments: () => [claimRecordComment({ session: "worker-2623", branch: BRANCH, worktree: WT })],
      keepWorktree: true, // no predecessorGone: true -- e.g. a still-running standing engineer releasing its own stalled claim
      removeWorktree: (() => { throw new Error("must not be called with keepWorktree"); }) as never,
      recordGone: (session: string) => recordPredecessorGone(session, { ledgerPath }),
    });
    assert.equal(declined.declined, true, "the release itself still lands -- only the attestation is withheld");
    assert.equal(predecessorGoneReading("worker-2623", { ledgerPath }), null,
      "CONFIRMED: nothing was recorded, so a same-name respawn cannot implicitly adopt a tree its still-live predecessor may still be using");
    const adopt = implicitAdoptSession({ worktree: WT, mySession: "worker-2623", exists: () => true, owner: () => "worker-2623",
      predecessorGone: (session: string) => predecessorGoneReading(session, { ledgerPath }) });
    assert.equal(adopt, undefined, "the ordinary respawn's implicit adopt does NOT fire -- reviewer-2754's exact failure scenario, closed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#2748 reproduces the #2623 incident: a same-session-name reclaim of a stamped, gone predecessor's tree REUSES it -- and stays refused otherwise", () => {
  const claimAs = (gone: boolean | null) => {
    const stamped: [string, string][] = [];
    const order: string[] = [];
    const adopt = implicitAdoptSession({ worktree: WT, mySession: "worker-2623", exists: () => true, owner: () => "worker-2623",
      predecessorGone: () => gone });
    const result = claimWithWorktree(2416, "worker-2623", {
      branch: BRANCH, worktree: WT, adopt,
      run: ((cmd: string, args: string[]) => { order.push(`${cmd} ${args.join(" ")}`); return args.includes("symbolic-ref") ? `${BRANCH}\n` : ""; }) as never,
      exists: () => true, owner: () => "worker-2623",
      stamp: (w: string, sess: string) => { stamped.push([w, sess]); },
      claim: (() => ({ claimed: true, statusMoved: true })) as never,
    });
    return { result, stamped, order };
  };
  const reused = claimAs(true);
  assert.equal(reused.result.claimed, true, "CONTROL: confirmed-gone predecessor -- the respawn's own claim succeeds");
  assert.deepEqual(reused.stamped, [[WT, "worker-2623"]], "re-stamped to the new instance, same name");
  assert.equal(reused.order.some((c) => /fetch|worktree add|worktree remove|branch -D/.test(c)), false,
    "nothing created, nothing removed -- the tree and its uncommitted work are reused in place, exactly as #2470's `--adopt` does");

  for (const gone of [false, null] as const) {
    const refused = claimAs(gone);
    assert.equal(refused.result.claimed, false, `liveness=${gone}: the ordinary #1432 refusal stays`);
    assert.match((refused.result as { reason: string }).reason, /ALREADY EXISTS, stamped by `worker-2623`/,
      "the incident's own refusal text -- unchanged when the predecessor is not CONFIRMED gone");
  }
});

test("#2748 `adoptFor` (CLI wiring): an explicit `--adopt=` always wins, and the implicit ruling is asked ONLY for `claim` given both --branch and --worktree", () => {
  const NOWHERE = "/home/agent/repos/does-not-exist-2748";
  assert.equal(adoptFor("claim", "worker-2623", { adoptFlag: "worker-9", branch: BRANCH, worktree: NOWHERE }), "worker-9",
    "an explicit flag is never overridden by the implicit ruling");
  assert.equal(adoptFor("dispatch", "worker-2623", { branch: BRANCH, worktree: NOWHERE }), undefined,
    "dispatch precedes any tree existing -- the implicit ruling is never asked");
  assert.equal(adoptFor("claim", "worker-2623", { worktree: NOWHERE }), undefined, "no --branch -- never asked");
  assert.equal(adoptFor("claim", "worker-2623", { branch: BRANCH }), undefined, "no --worktree -- never asked");
  assert.equal(adoptFor("claim", "worker-2623", { branch: BRANCH, worktree: NOWHERE }), undefined,
    "asked, but the tree does not exist on disk -- the real `existsSync` answers false, same as `implicitAdoptSession`'s own control");
});

test("#2842 `worktreeCleanliness` reads FOUR ways, and each one alone is refused under its own name (a one-way check is caught)", () => {
  const fx = scratchTree();
  try {
    assert.deepEqual(worktreeCleanliness({ worktree: fx.tree, branch: CLEAN_BRANCH }), { clean: true },
      "CONTROL: a fresh tree at origin/main, stamped, is clean -- the stamp is this tree's marker (the scratch repo has no .gitignore for it) and is not dirt");
    const why = () => (worktreeCleanliness({ worktree: fx.tree, branch: CLEAN_BRANCH }) as { why?: string }).why;

    writeFileSync(join(fx.tree, "tracked.txt"), "two\n");
    assert.match(String(why()), /uncommitted changes to tracked files \(.*tracked\.txt/, "way 1: a tracked file modified");
    fx.git("checkout", "--quiet", "--", "tracked.txt");

    writeFileSync(join(fx.tree, "new.txt"), "x\n");
    assert.match(String(why()), /untracked files \(\?\? new\.txt/, "way 2: an untracked file");
    rmSync(join(fx.tree, "new.txt"));
    assert.equal(why(), undefined, "CONTROL: both dirt readings clear when the dirt does");

    writeFileSync(join(fx.tree, "tracked.txt"), "three\n");
    fx.git("-c", "user.email=t@example.invalid", "-c", "user.name=t", "commit", "--quiet", "-am", "unpushed");
    assert.match(String(why()), /HEAD is 1 commit\(s\) ahead of origin\/main/, "way 3: a commit ahead of origin/main");

    // way 4 ALONE: HEAD detached back at origin/main (not ahead), the branch still holding the unpushed commit.
    fx.git("checkout", "--quiet", "--detach", "origin/main");
    assert.match(String(why()), /branch `agent\/clean-respawn-2842`'s tip is not an ancestor of origin\/main/,
      "way 4: a HEAD-only reading calls this tree clean; the branch tip says otherwise");
    // and with NO branch to name, the same tree reads clean: the fourth reading is the branch's, not HEAD's.
    assert.deepEqual(worktreeCleanliness({ worktree: fx.tree }), { clean: true }, "no branch named and none attached -- nothing to read");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("#2842 `worktreeCleanliness` -- a git that cannot answer is NOT clean, and says so", () => {
  const out = worktreeCleanliness({ worktree: "/nonexistent/wt" }, { run: (() => { throw new Error("fatal: cannot change to '/nonexistent/wt'"); }) as never });
  assert.equal(out.clean, false);
  assert.match((out as { why: string }).why, /git could not answer \(fatal: cannot change.*"could not ask" is not "clean"/);
});

test("#2842 `implicitAdoptSession`: a CLEAN own tree is adopted with NO predecessor-gone record; a dirty one, a stranger's, and a live predecessor are not", () => {
  const rule = (over: { clean?: boolean; gone?: boolean | null; owner?: string | null } = {}) => implicitAdoptSession({
    worktree: WT, mySession: "worker-2842", exists: () => true,
    owner: () => (over.owner === undefined ? "worker-2842" : over.owner),
    predecessorGone: () => (over.gone === undefined ? null : over.gone),
    clean: () => over.clean ?? true,
  });
  assert.equal(rule(), "worker-2842", "the row's Open-check: own stamped tree, clean, NO record (gone is null) -- adopted");
  assert.equal(rule({ clean: false }), undefined, "CONTROL: the same tree dirty and no record -- refused as before");
  assert.equal(rule({ clean: false, gone: true }), "worker-2842", "CONTROL: dirty with the record is #2748's path, unchanged");
  assert.equal(rule({ owner: "worker-9" }), undefined, "a clean tree stamped by someone else is never adopted");
  assert.equal(rule({ owner: null }), undefined, "nor an unstamped one");
  assert.equal(rule({ gone: false }), undefined, "a reading that the predecessor is ALIVE outranks a clean tree");
});

test("#2842 through `claimWithWorktree` over a real scratch tree: clean proceeds with no record and creates nothing; each dirt is refused, naming it", () => {
  const fx = scratchTree();
  try {
    const claims: string[] = [];
    const claim = (() => { claims.push("claimed"); return { claimed: true, statusMoved: true }; }) as never;
    const ledgerPath = join(fx.root, "wake-ledger");
    const attempt = () => {
      const adopt = implicitAdoptSession({ worktree: fx.tree, mySession: "worker-2842", exists: existsSync, owner: (w) => readFileSync(join(w, ".a11y-owner"), "utf8").trim(),
        predecessorGone: (s: string) => predecessorGoneReading(s, { ledgerPath }), clean: (w) => worktreeCleanliness({ worktree: w, branch: CLEAN_BRANCH }).clean });
      return claimWithWorktree(2842, "worker-2842", { branch: CLEAN_BRANCH, worktree: fx.tree, adopt, claim, run: scratchRun });
    };
    assert.equal(predecessorGoneReading("worker-2842", { ledgerPath }), null, "no predecessor-gone record exists, and the claim must not need one");
    assert.equal(attempt().claimed, true, "the clean tree is adopted");
    assert.deepEqual(claims, ["claimed"]);
    assert.equal(existsSync(join(fx.tree, "tracked.txt")), true, "and nothing was removed or recreated");

    writeFileSync(join(fx.tree, "new.txt"), "x\n");
    const refused = attempt() as { claimed: false; reason: string };
    assert.equal(refused.claimed, false);
    assert.match(refused.reason, /ALREADY EXISTS, stamped by `worker-2842`/);
    assert.match(refused.reason, /YOUR OWN tree.*because it has untracked files \(\?\? new\.txt\).*--adopt=worker-2842/,
      "the refusal names the reading that failed and the exit, instead of only ALREADY EXISTS");
    assert.deepEqual(claims, ["claimed"], "and no claim was written for the refused one");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("#2470 (10) `decline --answer=<session>` releases to that session's `answer:` label, NOT to `ready`, and refuses to be a finding too", () => {
  const board = releaseBoard();
  const done = declineRow(2416, "worker-7", { run: board.run as never, fetchComments: () => RECORD, moveStatus: NO_STATUS as never,
    keepWorktree: true, answer: "product-manager", recordGone: NOOP_RECORD_GONE });
  assert.equal(done.declined, true);
  // #3942: `backlog` goes WITH the answer label -- `answer:` is not a state, and removing it (the answerer's act) left fourteen rows in none.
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
  assert.ok(scene.execs.findIndex((e) => e === decline) > -1 && closeAt > -1, "and the close came first, so nothing the instance does can race the read");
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
  // ...and a branch already on ORIGIN keeps the tree even when it is clean and pushed: the respawn's claim would refuse over that branch.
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
  // THE CONTROL: the same request for a spare closes it.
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
  // ...and the line the performer WRITES is one of these, not a lookalike.
  const scene = releaseHost({ world: { unpushed: 1 } });
  performRelease(STALL, scene.deps);
  assert.equal(isReleaseLine(scene.cycles[0]), true);
});

test("#2470 (8/10) a blocked or merged release is REFUSED, before any write, when the holder now holds work; a stalled one keeps it", () => {
  const dirty: World = { dirty: [{ file: "a.mjs", ago: 1 }] };
  for (const why of ["blocked", "merged"] as const) {
    const scene = releaseHost({ world: dirty });
    const got = performRelease({ ...STALL, why, edges: [2258], mergedPr: 2497, answer: "product-manager" }, scene.deps);
    assert.equal(got.released, false, why);
    assert.match(got.why, /holds work/);
    assert.deepEqual([scene.runs.some((a) => a.includes("close")), scene.decline(), scene.comments().length], [false, undefined, 0], "nothing was changed");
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

  // The decline fails AFTER the close: the row is still claimed and there is no process. No line, no comment, no record...
  const declined = releaseHost({ declineStatus: 1, world: { unpushed: 1 } });
  assert.equal(performRelease(STALL, declined.deps).released, false);
  assert.deepEqual([declined.cycles.length, declined.comments().length, Object.keys(declined.kept).length], [0, 0, 0]);
  // ...and the retry on the next tick finds the workspace ABSENT, closes nothing and declines: exactly ONE line for the whole release.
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
  assert.equal((got as { worktree: string }).worktree, WT, "the pane opens in the kept tree, not in a fresh `wt-2407`");
  assert.deepEqual(scene.forgotten, [2407], "and the record is dropped once it has been used");
  assert.equal(scene.execs.some((e) => e.args.join(" ").includes("worktree add") && e.args[3]?.endsWith("wt-2407")), false, "it created NOTHING");
  // THE CONTROL: with no kept record the spawner is exactly what it was -- a fresh tree, fresh branch, no --adopt.
  const fresh = spawnHost({ kept: null });
  fresh.claimer.claim(SPAWN_ORDER, "worker-2407", {});
  assert.deepEqual(fresh.claimArgs(), ["claim", "2407", "--session=worker-2407", "--branch=agent/one-instance-one-row-2407", "--worktree=../wt-2407"]);
  assert.deepEqual(fresh.forgotten, []);
});
