/**
 * The decline that ends a claim: a clean tree kept with its commits, a dirty tree refused, the release record, and the respawn's adoption of a kept tree.
 */
import { afterEach, test } from "node:test";





import { mkdtempSync, rmSync } from "node:fs";





import { tmpdir } from "node:os";





import { join } from "node:path";





import assert from "node:assert/strict";
import {
  claimRecordComment,
  declineRow,
  claimWithWorktree,
  worktreeTargetReason,
  worktreeFlagsReason,
  implicitAdoptSession,
  predecessorLivenessUnknown,
  predecessorGoneReading,
  recordPredecessorGone,
  adoptFor,
} from "../../row-claim.ts";





import { forgetActivation } from "../../plugins/active.ts";





import { BRANCH, NOOP_RECORD_GONE, NO_STATUS, RECORD, WT, releaseBoard } from "./claim-stalled-fixture.ts";







afterEach(() => forgetActivation());

test("#2470 (7a) a CLEAN tree with UNPUSHED commits keeps them across the release: `--keep-worktree` removes nothing", () => {
  const board = releaseBoard();
  const removed: string[] = [];
  const kept = declineRow(2416, "worker-7", { run: board.run as never, fetchComments: () => RECORD, moveStatus: NO_STATUS as never,
    keepWorktree: true, removeWorktree: ((p: string) => { removed.push(p); return { removed: true }; }) as never,
    recordGone: NOOP_RECORD_GONE });
  assert.equal(kept.declined, true);
  assert.deepEqual(removed, [], "the recorded worktree is not removed, so the commits that live only there survive");
  assert.equal(board.calls.some((a) => a.includes("worktree") && a.includes("remove")), false, "and no `git worktree remove` ran at all");
  assert.deepEqual(board.edits()[0].added, ["ready"], "the row goes back to the pool (it was ready before the claim)");
  assert.ok(board.edits()[0].removed.includes("session:worker-7"), "and the holder's labels come off, which is what makes it a release");
  assert.ok(board.comments().some((body) => body.includes("released by")), "and the release is RECORDED, so `check` stops naming the tree");

  const control: string[] = [];
  declineRow(2416, "worker-7", { run: releaseBoard().run as never, fetchComments: () => RECORD, moveStatus: NO_STATUS as never,
    removeWorktree: ((p: string) => { control.push(p); return { removed: true }; }) as never });
  assert.deepEqual(control, [WT], "without `keepWorktree` the tree IS removed -- the defect this clause is about");
});

test("#3407 releasing a nothing-claim POSTS the release record, so a later claim that wrote nothing cannot inherit the old one's time", () => {
  const release = (comments: string[]) => {
    const board = releaseBoard();
    const got = declineRow(2416, "worker-7", { run: board.run as never, fetchComments: () => comments, moveStatus: NO_STATUS as never, recordGone: NOOP_RECORD_GONE });
    assert.equal(got.declined, true);
    return board.comments().filter((body) => body.includes("released by"));
  };
  assert.equal(release([claimRecordComment({ session: "worker-7", nothing: "the claim named no branch and no worktree" })]).length, 1);
  assert.deepEqual(release([]), [], "CONTROL: a row that recorded nothing at all still has no record to supersede, and none is posted");
});

test("#2470 (7a) a DIRTY tree is neither removed nor refused into a stuck claim", () => {
  const dirty = () => ({ removed: false as const, reason: `${WT} has uncommitted change(s) -- refusing to remove it: ?? new-file.mjs`, files: ["?? new-file.mjs"] });
  const stuck = declineRow(2416, "worker-7", { run: releaseBoard().run as never, fetchComments: () => RECORD, moveStatus: NO_STATUS as never,
    removeWorktree: dirty as never });
  assert.equal(stuck.declined, false, "CONTROL: without the flag a dirty tree refuses the whole decline, so the claim can never be released");
  const board = releaseBoard();
  const freed = declineRow(2416, "worker-7", { run: board.run as never, fetchComments: () => RECORD, moveStatus: NO_STATUS as never,
    keepWorktree: true, removeWorktree: dirty as never, recordGone: NOOP_RECORD_GONE });
  assert.equal(freed.declined, true, "with it the release goes through and the labels come off");
  assert.ok(board.edits().length === 1);
});

test("#2470 (7b) the respawn's claim ADOPTS the kept tree: nothing is created, nothing is removed, and it is re-stamped to the new instance", () => {
  const order: string[] = [];
  const stamped: [string, string][] = [];
  const claims: { worktree?: string; branch?: string; adoptedBranch?: string }[] = [];
  const adopt = (over: { owner?: string | null; head?: string; exists?: boolean; claimed?: boolean } = {}) => claimWithWorktree(2416, "worker-2416", {
    branch: BRANCH, worktree: WT, adopt: "worker-7",
    run: ((cmd: string, args: string[]) => { order.push(`${cmd} ${args.join(" ")}`); return args.includes("symbolic-ref") ? `${over.head ?? BRANCH}\n` : ""; }) as never,
    exists: () => over.exists ?? true, owner: () => (over.owner === undefined ? "worker-7" : over.owner),
    stamp: (w: string, sess: string) => { stamped.push([w, sess]); },
    claim: ((_n: number, _s: string, deps: { worktree?: string; branch?: string; adoptedBranch?: string }) => { claims.push(deps); return over.claimed === false ? { claimed: false, reason: "B2 refused" } : { claimed: true, statusMoved: true }; }) as never });
  const won = adopt();
  assert.equal(won.claimed, true);
  assert.deepEqual(stamped, [[WT, "worker-2416"]], "the tree becomes the new instance's");
  assert.deepEqual(claims.map(({ branch, worktree }) => ({ branch, worktree })), [{ branch: BRANCH, worktree: WT }],
    "the claim RECORDS the existing branch and worktree");
  assert.equal(order.some((c) => /fetch|worktree add|worktree remove/.test(c)), false, "it creates nothing and removes nothing");
  assert.deepEqual(claims.map((c) => c.adoptedBranch), [BRANCH], "#2769: the adopted branch reaches the claim, so B4 can tell its own PR");

  order.length = 0; stamped.length = 0;
  const lost = adopt({ claimed: false });
  assert.equal(lost.claimed, false);
  assert.match((lost as { reason: string }).reason, /left in place, with its work, and re-stamped `worker-7`/);
  assert.deepEqual(stamped, [[WT, "worker-2416"], [WT, "worker-7"]]);
  assert.equal(order.some((c) => /worktree remove|branch -D/.test(c)), false, "unlike a tree the claim just made, this one is never torn down on a lost race");
});

test("#2470 (7b) a worktree stamped by a DIFFERENT session -- or by nobody, or on another branch -- is STILL REFUSED (the #1432 guard stays)", () => {
  const reason = (over: { owner?: string | null; exists?: boolean; head?: string | null }) => worktreeTargetReason(
    { branch: BRANCH, worktree: WT, issueNumber: 2416, adopt: "worker-7" },
    { exists: () => over.exists ?? true, owner: () => (over.owner === undefined ? "worker-7" : over.owner),
      run: (() => { if (over.head === null) throw new Error("detached"); return `${over.head ?? BRANCH}\n`; }) as never });
  assert.equal(reason({}), null, "CONTROL: the previous holder's own tree, on its branch, is adopted");
  assert.match(String(reason({ owner: "worker-9" })), /stamped by `worker-9`, not `worker-7`/);
  assert.match(String(reason({ owner: null })), /UNSTAMPED/);
  assert.match(String(reason({ head: "agent/other-1" })), /not --branch=agent\/one-instance-one-row-2407/);
  assert.match(String(reason({ head: null })), /no branch \(detached\)/);
  assert.match(String(reason({ exists: false })), /does not exist -- there is nothing to adopt/);
  const plain = worktreeTargetReason({ branch: BRANCH, worktree: WT, issueNumber: 2416 },
    { exists: () => true, owner: () => "worker-7", run: (() => "") as never });
  assert.match(String(plain), /ALREADY EXISTS, stamped by `worker-7`/);
});

test("#2470 (7b) `--adopt` is refused without both --branch and --worktree, and is not a way to name one only", () => {
  assert.match(String(worktreeFlagsReason({ adopt: "worker-7" })), /--adopt needs --branch and --worktree/);
  assert.match(String(worktreeFlagsReason({ adopt: "worker-7", branch: BRANCH })), /--adopt needs --branch and --worktree/);
  assert.equal(worktreeFlagsReason({ adopt: "worker-7", branch: BRANCH, worktree: WT }), null);
  assert.equal(worktreeFlagsReason({}), null, "and a claim naming neither is unchanged");
});

test("#2748 `implicitAdoptSession` -- the ruling: fires ONLY for the claimant's own tree AND a CONFIRMED-gone predecessor", () => {
  const rule = (over: { exists?: boolean; owner?: string | null; gone?: boolean | null } = {}) => implicitAdoptSession({
    worktree: WT, mySession: "worker-2623",
    exists: () => over.exists ?? true,
    owner: () => (over.owner === undefined ? "worker-2623" : over.owner),
    predecessorGone: () => (over.gone === undefined ? true : over.gone),
  });
  assert.equal(rule(), "worker-2623", "CONTROL: the claimant's own stamped tree, predecessor confirmed gone -- implicit adopt fires");
  assert.equal(rule({ exists: false }), undefined, "no tree, nothing to adopt");
  assert.equal(rule({ owner: "worker-9" }), undefined, "a DIFFERENT session's tree is never auto-adopted -- #1432 stays");
  assert.equal(rule({ owner: null }), undefined, "an UNSTAMPED tree is never auto-adopted either");
  assert.equal(rule({ gone: false }), undefined, "predecessor confirmed STILL ALIVE -- refuses (a genuine collision, not a stale stamp)");
  assert.equal(rule({ gone: null }), undefined,
    "Done-when 2: liveness CANNOT be confirmed (herdr read unavailable / #2747 not yet wired in) -- the refusal stays");
});

test("#2748 `predecessorLivenessUnknown` -- the pure stub answers \"cannot tell\", for tests and any caller with no ledger to read", () => {
  assert.equal(predecessorLivenessUnknown(), null);
  assert.equal(implicitAdoptSession({ worktree: WT, mySession: "worker-2623", exists: () => true, owner: () => "worker-2623",
    predecessorGone: predecessorLivenessUnknown }), undefined, "a caller that never learns anything never fires the implicit adopt");
});

function assertPredecessorRecordRoundTrips(ledgerPath: string) {
  assert.equal(predecessorGoneReading("worker-2623", { ledgerPath }), null,
    "CONTROL: nothing recorded yet -- cannot tell, same answer as the pure stub");
  recordPredecessorGone("worker-2623", { ledgerPath });
  assert.equal(predecessorGoneReading("worker-2623", { ledgerPath }), true,
    "a decline that recorded it IS the confirmation -- now the ordinary claim can find it");
  assert.equal(predecessorGoneReading("worker-9", { ledgerPath }), null,
    "a DIFFERENT session's record answers nothing for this one -- still cannot tell");
}

test("#2748 `predecessorGoneReading`/`recordPredecessorGone`: what actually makes production reachable, not #2747 -- reviewer-2754's blocker", () => {
  const dir = mkdtempSync(join(tmpdir(), "a11y-2748-"));
  const ledgerPath = join(dir, "wake-ledger");
  try {
    assertPredecessorRecordRoundTrips(ledgerPath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function assertDeclineWritesTheRecord(ledgerPath: string) {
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
}

test("#2748 a `--keep-worktree` decline writes the record `adoptFor` reads back -- the real path, end to end, not a fake `predecessorGone`", () => {
  const dir = mkdtempSync(join(tmpdir(), "a11y-2748-decline-"));
  const ledgerPath = join(dir, "wake-ledger");
  try {
    assertDeclineWritesTheRecord(ledgerPath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function assertLiveDeclineWritesNothing(ledgerPath: string) {
  const board = releaseBoard(["in-progress", "session:worker-2623", "started", "was-ready"]);
  const declined = declineRow(2416, "worker-2623", {
    run: board.run as never, moveStatus: NO_STATUS as never,
    fetchComments: () => [claimRecordComment({ session: "worker-2623", branch: BRANCH, worktree: WT })],
    keepWorktree: true,
    removeWorktree: (() => { throw new Error("must not be called with keepWorktree"); }) as never,
    recordGone: (session: string) => recordPredecessorGone(session, { ledgerPath }),
  });
  assert.equal(declined.declined, true, "the release itself still lands -- only the attestation is withheld");
  assert.equal(predecessorGoneReading("worker-2623", { ledgerPath }), null,
    "CONFIRMED: nothing was recorded, so a same-name respawn cannot implicitly adopt a tree its still-live predecessor may still be using");
  const adopt = implicitAdoptSession({ worktree: WT, mySession: "worker-2623", exists: () => true, owner: () => "worker-2623",
    predecessorGone: (session: string) => predecessorGoneReading(session, { ledgerPath }) });
  assert.equal(adopt, undefined, "the ordinary respawn's implicit adopt does NOT fire -- reviewer-2754's exact failure scenario, closed");
}

test("#2748 reviewer-2754's second verdict: a `--keep-worktree` decline WITHOUT `--predecessor-gone` never writes the record -- a live session's own release is not proof of death", () => {
  const dir = mkdtempSync(join(tmpdir(), "a11y-2748-live-decline-"));
  const ledgerPath = join(dir, "wake-ledger");
  try {
    assertLiveDeclineWritesNothing(ledgerPath);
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

  function assertRefusedWhenNotConfirmedGone(gone: boolean | null) {
    const refused = claimAs(gone);
    assert.equal(refused.result.claimed, false, `liveness=${gone}: the ordinary #1432 refusal stays`);
    assert.match((refused.result as { reason: string }).reason, /ALREADY EXISTS, stamped by `worker-2623`/,
      "the incident's own refusal text -- unchanged when the predecessor is not CONFIRMED gone");
  }

  for (const gone of [false, null] as const) {
    assertRefusedWhenNotConfirmedGone(gone);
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
