// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Importing anything from `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`, work-gate.ts:162), and this file never lets it run: every seam here is handed an injected `run` or reads the fake code host's world (A11-160, step 6: the readers that moved into the GitHub plugin's rows). Measured 2026-09-23 -- 173/173 pass with `gh` off `PATH` entirely and `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` unset, which is what makes this a verified claim rather than a hopeful one. Without it the acceptance job refuses the row's own declared command and verifies NOTHING (#2106 hit exactly that).
/**
 * #912: six sessions held standing crons to ask questions one API call answers, so the failures that matter are the ones that would put the org back to sleep or wake all of it.
 * A refused read must never read as quiet: both readers return `null` for a refusal, never `[]`, because a refused `gh` exits non-zero with empty stdout.
 * The positive controls matter as much, because a `decide` that returned `[]` for everything would satisfy every no-order case and wake nobody.
 * The gate remembers a rate-limit refusal for the process, so `beforeEach` must clear it.
 * The wake modules imported below run nothing on import.
 */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, mkdtempSync, realpathSync,
  existsSync, writeFileSync, cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { join, dirname, relative } from "node:path";
import { homeHostConfig } from "../host-config.ts";
import { fileURLToPath, pathToFileURL } from "node:url";
import { HOME_CHECKOUT } from "../project-config.ts";
import { TOOL_ROOT, copyToolAndProject, importClosure, toolFile } from "./copied-tool-fixture.ts";
import { judgePin, type Declaration } from "../lib/pin-ratchet.ts";
import { deriveClosureRequirements, createClosureMemo } from "../acceptance-commands/command-classes-and-declarations.ts";
import { patchIdOfDiff } from "../review/review-verdict.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";

/**
 * A11-160 (step 6): the readers this file tests that moved into the GitHub plugin's rows (the required checks, `main`'s tip, the closed answer rows, the recently closed rows, a row's timeline, a pull request's commits and
 * patch, the ready flip) read the FAKE code host's world, which a test seeds; nothing here hands them GitHub's answers. What each operation sends and how it reads GitHub's answer is the plugin's, and tested there
 * (`plugins/github/rows/gate-reads.test.ts`, `gate-pull-reads.test.ts`, `required-contexts.test.ts`).
 */
const seedHost = () => {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  return host;
};
const seedWorld = () => seedHost().rowsWorld;
/** A `run` for a reader that takes one: the fake code host acts on its own state, so a call to it means a reader reached for GitHub. */
const noGh = (): string => {
  throw new Error("the fake code host acts on its own state: no gh is run");
};
afterEach(() => forgetActivation());
import { MAX_ROW_ORDERS_PER_TICK, comparablePrFiles, ownerOf, NOT_PICKABLE, NOT_STARTABLE, ROUTED_TO, PROMOTION_ASK_WINDOW_MS, HOUR_MS, PARKED_LABEL } from "../work-gate/vocabulary.ts";
import { readCommitShas, readPatchId, withPatchIds, readWorktreeStamps, reviewBlocked, reviewableHead, pipelineCodeownerReviewMissing } from "../work-gate/causes/pr-reviews.ts";
import { decide as decideOnHost, anyBlockerClearingCandidate, rowsOffBoardOrSay, refusedReadCount, SHARED_OUTAGE_READS, sharedReadOutage, markOutageReads } from "../work-gate/tick/tick-decisions-and-flags.ts";
import { checksSettledGreen, anyChecksRed, conflictedPrs, conflictStateOf, reviewStateOf, REVIEW_STATE } from "../work-gate/pr-state.ts";
import { readPrs, OPEN_PRS_FIRST_PAGE, OPEN_PRS_LIMIT, OPEN_ROWS_LIMIT, EXIT, draining, DRAIN_MARKER, GH_READS, GIT_READS } from "../work-gate/reads/read-memo-and-exit.ts";
import { readReadyRows, readPromotableRows, readClaimedRowComments, readOpenRows, readRowBranches } from "../work-gate/reads.ts";
import { CAUSES, START_CAUSES, JUDGMENT_CAUSES } from "../cause-declaration.ts";
import { stalledOrder, performActions, openRowState, waitingBreakdown } from "../work-gate/orders.ts";
import { requiredCheckNames, readBaseTip, baseTipWhenRed, shouldBeMerging as shouldBeMergingPrs } from "../work-gate/causes/pr-checks.ts";
import { partitionUnclaimed, blockersFromRows, rowBranchOrders, closesUnresolvedOrders, closesUnresolvedPrs } from "../work-gate/causes/rows-claims.ts";
import { deadMansSwitch, cannotAskReport } from "../work-gate/causes/org-health-host.ts";
import { hostDriftOrders, blockerClearedOrders } from "../work-gate.ts";
import { mergeConflictOrders, ownerOfPr, redOnlyBySupersededRun, reviewBlockedOrders } from "../work-gate/pr-orders/pr-gate-readings.ts";
import { unfiledEpics, epicOrders, finishedEpics, finishedEpicOrders, epicRowsOf, doneWhenLines } from "../work-gate/causes/rows-epics.ts";
import { fleetBatchRows, fleetBatchOrders, partitionFleetBatch, FLEET_GATED_SELECTOR } from "../work-gate/causes/rows-fleet-batch.ts";
import { unclaimedBlockerClearedOrders, unclaimedClearings, promotionAskWindow, readRecentlyClosed, PROMOTION_ASK_OFFSETS_MS, PROMOTION_ASK_PERIOD_MS } from "../work-gate/causes/rows-blocker-cleared.ts";
import { claimedRowAmendedOrders, constraintsAfterClaim, amendmentsOn, CONSTRAINT_COMMENT_MARKER, CONSTRAINT_BODY_PREFIX } from "../work-gate/causes/rows-amended.ts";
import { answersOwed, answerOrders, withAnswerLabel, rowsOwingAnswers, readClosedAnswerRows, withoutEndedAnswerSessions, endedSessionLabels, blockedWithoutReferent, blockedReferentOrders, bareAnswerLabelOrders, readRowTimeline } from "../work-gate/causes/rows-answers.ts";
import { withEndedLabels, withPrOwners } from "../work-gate/pr-owners.ts";
import { NEEDS_CHAIRMAN_LABEL as CHAIRMAN_LABEL, SESSION_PREFIX } from "../project-vocabulary.ts";
import { ANSWER_PREFIX } from "../waiting-condition.ts";
import { readRowsOffBoard, rowsOffBoard, rowOffBoardOrders, ROW_OFF_BOARD_GRACE_MS } from "../work-gate/causes/rows-off-board.ts";
import { forgetRefusedReads } from "../ticket-port/rows-by-label.ts";
import { primaryLaunchRefusal, launchCheckoutOf }
  from "../board-snapshot-scope.ts";
import { primaryStaleOrders, withStalePrimaryNotice } from "../work-gate/causes/org-health-host-drift.ts";
beforeEach(() => forgetRefusedReads());
import { readLedger, WAKE_TTL_MS } from "../wake/session-endings.ts";
import { addressed, deliver } from "../wake/fyi-queue.ts";
import { MAX_DELIVERIES } from "../wake/fyi-delivery-and-limits.ts";
import { escalateStuck } from "../wake/merge-queue-wait.ts";
import { undelivered, JUDGMENT_TTL_MS, deliveryCounts } from "../wake/seat-reset.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { testEach } from "../lib/test-each.ts";
import { workGateSource } from "../lib/work-gate-source.ts";
import { connectionOf, readsRowsByLabel,
  type FakeRow } from "./rows-by-label-fixtures.ts";
/**
 * Each check carries a name, because `newestPerName` keys on it: a check without one is dropped and every PR reads as having no checks.
 */
const GREEN = [{ name: "ci", status: "COMPLETED", conclusion: "SUCCESS" }];
const RED = [{ name: "ci", status: "COMPLETED", conclusion: "FAILURE" }];
const PENDING = [{ name: "ci", status: "IN_PROGRESS", conclusion: null }];
const HEAD = "abc12345deadbeefcafe000011112222";

/**
 * The numbers of the rows the promotion reader keeps from a fixture shelf, reading it as the gate does.
 * @param rows the fixture rows, as the shelf holds them
 */
const promotableNumbers = (rows: unknown[]) => {
  const got = readPromotableRows(() => connectionOf(rows as FakeRow[]));
  assert.ok(got !== null, "the fixture read must not be refused");
  return got.map((r: { number: number }) => r.number);
};

/**
 * `decide` over one green draft that carries these comments, and no ready rows.
 * @param n the PR number of the draft
 * @param comments the comments on the draft
 */
function decideReviewedDraft(n: number, comments: { body: string }[]) {
  return decide({ prs: [draft(n, GREEN, comments)], readyRows: [] });
}

/**
 * @param prNumber the number GitHub gave the draft
 * @param rollup the status checks the PR reports
 * @param comments the comments on the PR
 */
function draft(prNumber: number, rollup: unknown[], comments: { body: string }[] = []) {
  return { number: prNumber, isDraft: true, headRefOid: HEAD, statusCheckRollup: rollup, isCrossRepository: false,
    author: { login: "worker-judge" }, comments, labels: [] };
}

test("#912: a settled green draft with no verdict wakes its parity reviewer -- and nothing else does", () => {
  const orders = decide({ prs: [draft(1, GREEN), draft(2, GREEN)], readyRows: [] });
  assert.deepEqual(orders.map((o) => o.session), ["reviewer-1", "reviewer-2"],
    "PR n's reviewer is `reviewer-<n>` (#2401); the odd/even split is retired");
  assert.equal(orders[0].cause, "draft-awaiting-verdict");
  assert.ok(CAUSES.includes(orders[0].cause), "every emitted cause is declared in CAUSES");

  const red = decide({ prs: [draft(3, RED)], readyRows: [] });
  assert.deepEqual(red.map((o) => o.cause), ["pr-checks-failing"], "a red draft is its author's to fix");
  assert.ok(!red.some((o) => o.session.startsWith("reviewer")), "and no reviewer is spent on a red head");

  assert.equal(decide({ prs: [draft(5, PENDING)], readyRows: [] }).length, 0, "a pending draft wakes nobody");
  assert.equal(checksSettledGreen(PENDING), null, "pending is neither, and says so");
  assert.equal(checksSettledGreen([]), null, "no checks at all is neither");
  assert.equal(checksSettledGreen(GREEN), true);
  assert.equal(checksSettledGreen(RED), false);

  assert.equal(decide({ prs: [{ ...draft(11, GREEN), isDraft: false }], readyRows: [] }).length, 1);
});

test("#912: a verdict settles its own head and no other", () => {
  const settled = decideReviewedDraft(7, [{ body: "Review of #7 at `abc12345`, by `reviewer`: convinced." }]);
  assert.deepEqual(settled.map((o: { cause: string }) => o.cause), ["draft-convinced-not-ready"],
    "a verdict at THIS head settles the REVIEW, and hands the draft on to be promoted");
  assert.ok(!settled.some((o: { session: string }) => o.session.startsWith("reviewer")),
    "no reviewer may be re-woken for a head they have already answered");

  const stale = [{ body: "Review of #9 at `deadbeef`, by `reviewer`: convinced." }];
  assert.equal(decide({ prs: [draft(9, GREEN, stale)], readyRows: [] }).length, 1,
    "a verdict at a PREVIOUS head does not settle the current one");

  const answered = decideReviewedDraft(13, [{ body: "Review of #13 at `abc12345`, by `reviewer`: UNCONVINCED" }]);
  assert.deepEqual(answered.map((o: { cause: string }) => o.cause), ["verdict-not-convinced"],
    "a refusal is the author's to answer -- it is not nothing, which is how #1630 stalled");
  assert.ok(!answered.some((o: { session: string }) => o.session.startsWith("reviewer")),
    "and the reviewer who refused is not asked again");
});

test("#2001: a NOT CONVINCED verdict is routed by the PR's own session label, causeKey included", () => {
  const refused = [{ body: "Review of #13 at `abc12345`, by `reviewer`: not convinced." }];
  const owned = { ...draft(13, GREEN, refused), labels: [{ name: "session:worker-tooling" }] };
  const [order] = decide({ prs: [owned], readyRows: [] }) as { cause: string, session: string,
    causeKey: string, prompt: string }[];
  assert.equal(order.cause, "verdict-not-convinced");
  assert.equal(order.session, "worker-tooling", "the gate holds the label already -- it does not send "
    + "product-manager to go and read it");
  assert.equal(order.causeKey, "worker-tooling/verdict-not-convinced/pr-13/abc12345",
    "the dedupe key names the session it is delivered to, or the ledger swallows the next one");

  assert.doesNotMatch(order.prompt, /decide whether it stands/,
    "the owner reworks by default -- adjudicating their own refusal is not their call");
  assert.match(order.prompt, /DISPUTE/, "and disputing it is the named escalation");
  assert.match(order.prompt, /product-manager decides/, "which still lands on the queue's first reader");
});

test("#2001/#2941: a NOT CONVINCED verdict on a PR NOBODY owns goes to ceo, the last rung, and says so", () => {
  const refused = [{ body: "Review of #13 at `abc12345`, by `reviewer`: not convinced." }];
  const [order] = decide({ prs: [draft(13, GREEN, refused)], readyRows: [] }) as { session: string,
    causeKey: string, prompt: string }[];
  assert.equal(order.session, "ceo");
  assert.equal(order.causeKey, "ceo/verdict-not-convinced/pr-13/abc12345");
  assert.equal(order.prompt, "#13 at `abc12345` carries a NOT CONVINCED verdict from reviewer and NOBODY COULD BE NAMED "
    + "as its owner (no session label, no live session holding a row it closes, its branch names or stamped its worktree). "
    + "You are the last answer: read the verdict, route the rework to the session that should do it "
    + "(`session:<name>` on the PR), or close the PR if the work was abandoned.");
});

test("#912: a claimed row is not work, and an unclaimed one names no session", () => {
  const rows = [{ number: 20, labels: [{ name: "ready" }] },
    { number: 21, labels: [{ name: "ready" }, { name: "in-progress" }] }];
  const orders = decide({ prs: [], readyRows: rows });
  assert.deepEqual(orders.map((o) => o.subject), ["row-20"],
    "`ready` WITHOUT `in-progress` is the unclaimed set, and the claimed row is excluded");

  assert.equal(orders[0].session, "engineers");

  assert.deepEqual(decide({ prs: [], readyRows: [] }), []);
});


test("every unclaimed row is its OWN order, so one tick can fill every idle engineer", () => {
  const rows = [30, 31, 32].map((n) => ({ number: n, labels: [{ name: "ready" }] }));
  const orders = decide({ prs: [], readyRows: rows });
  assert.deepEqual(orders.map((o) => o.subject), ["row-30", "row-31", "row-32"]);
  assert.equal(new Set(orders.map((o) => o.causeKey)).size, 3,
    "distinct keys, or the ledger would treat the queue as one already-delivered job");
});

test("rows go out OLDEST first -- a queue that hands out its newest starves its oldest", () => {
  const rows = [90, 12, 45].map((n) => ({ number: n, labels: [{ name: "ready" }] }));
  assert.deepEqual(decide({ prs: [], readyRows: rows }).map((o) => o.subject),
    ["row-12", "row-45", "row-90"]);
});

const priorityRow = (n: number, ...extra: string[]) =>
  ({ number: n, labels: [{ name: "ready" }, ...extra.map((e) => ({ name: e }))] });
const offered = (rows: unknown[], extra = {}) =>
  decide({ prs: [], readyRows: rows, ...extra })
    .filter((o: { cause: string }) => o.cause === "ready-row-unclaimed")
    .map((o: { subject: string }) => o.subject);

test("#2296: a higher-numbered row labelled `priority` is offered FIRST", () => {
  assert.deepEqual(offered([priorityRow(50), priorityRow(90, "priority")]), ["row-90", "row-50"]);
});

test("#2296: a `priority` row is inside the cap even when it is the highest-numbered of nine", () => {
  const rows = [...Array.from({ length: 8 }, (_, i) => priorityRow(100 + i)), priorityRow(999, "priority")];
  const names = offered(rows);
  assert.equal(names.length, MAX_ROW_ORDERS_PER_TICK);
  assert.equal(names[0], "row-999", "the slice must come AFTER the reorder, or the cap cuts the row it exists to lift");
  assert.ok(!offered(rows.map((r) => priorityRow(r.number))).includes("row-999"));
});

test("#2296: oldest-first holds within each group, priority and not", () => {
  const rows = [priorityRow(70), priorityRow(30, "priority"), priorityRow(20), priorityRow(80, "priority")];
  assert.deepEqual(offered(rows), ["row-30", "row-80", "row-20", "row-70"]);
});


test("#2293 a `priority` row keeps its lane owner, and an `answer:` shelf still hides it", () => {
  const orders = decide({ prs: [], readyRows: [priorityRow(20, "priority", "lane:ceo"),
    priorityRow(23, "priority", "answer:ceo"), priorityRow(30)] })
    .filter((o: { cause: string }) => o.cause === "ready-row-unclaimed");
  assert.deepEqual(orders.map((o: { subject: string, session: string }) => [o.subject, o.session]),
    [["row-20", "ceo"], ["row-30", "engineers"]],
    "#23 stays shelved despite the label; #20 goes to its lane owner rather than the engineer pool");
});

test("the per-tick cap bounds the REPORT, not the parallelism", () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ number: 100 + i, labels: [{ name: "ready" }] }));
  const orders = decide({ prs: [], readyRows: many });
  assert.equal(orders.length, MAX_ROW_ORDERS_PER_TICK,
    "uncapped, 30 rows would print ~30 UNDELIVERED lines every two minutes and bury the ones that matter");
  assert.ok(MAX_ROW_ORDERS_PER_TICK > 5,
    "the cap must exceed the engineer count or it would throttle real work rather than the log");
});

test("a row already woken for keeps its key, so the next tick does not recruit a second engineer", () => {
  const rows = [{ number: 40, labels: [{ name: "ready" }] }, { number: 41, labels: [{ name: "ready" }] }];
  const first = decide({ prs: [], readyRows: rows });
  const after = decide({ prs: [], readyRows: [rows[0], { ...rows[1], labels: [{ name: "ready" },
    { name: "in-progress" }] }] });
  assert.equal(after.find((o) => o.subject === "row-40")?.causeKey,
    first.find((o) => o.subject === "row-40")?.causeKey,
    "keyed on the queue DEPTH, every claim rewrote every remaining key and re-woke someone");
});

test("#912: the same state produces byte-identical orders, so the ledger can deduplicate", () => {
  const state = { prs: [draft(1, GREEN)], readyRows: [{ number: 20, labels: [{ name: "ready" }] }] };
  assert.equal(JSON.stringify(decide(state)), JSON.stringify(decide(state)),
    "causeKey is derived from GitHub state alone -- that is what lets the gate be stateless and re-run");
  assert.equal(decide(state)[0].causeKey, "reviewer-1/draft-awaiting-verdict/pr-1/abc12345");
});

test("#1286: a refused read returns null, an empty one returns [] -- and they are not the same", () => {
  const refusing = () => { throw new Error("gh exited non-zero with empty stdout"); };
  assert.equal(readPrs(refusing), null, "a refused PR read is null, NEVER [] -- [] reads as an empty queue");
  assert.equal(readReadyRows(refusing), null, "a refused Ready read is null, NEVER []");

  assert.deepEqual(readPrs(() => "[]"), [], "an empty queue is [] and means quiet");
  assert.deepEqual(readReadyRows(() => connectionOf([])), []);

  assert.equal(readPrs(() => '{"message":"Bad credentials"}'), null);
});

test("#912: the exit contract keeps its states (PACED is PARTIAL's twin, agent-org#1414), and 0 is QUIET on purpose", () => {
  assert.deepEqual(EXIT, { QUIET: 0, WORK: 1, CANNOT_ASK: 2, PARTIAL: 3, PACED: 4 });
  assert.equal(EXIT.QUIET, 0, "flipping this makes a rate-limited gate look like a quiet queue");
  assert.notEqual(EXIT.CANNOT_ASK, EXIT.QUIET, "a refused read is never a quiet one");
  assert.notEqual(EXIT.PARTIAL, EXIT.QUIET, "a half-examined queue is never a quiet one");
  assert.notEqual(EXIT.PACED, EXIT.QUIET, "a queue whose lanes were skipped by pacing is never a quiet one either: they were NOT examined");
});

test("#2685: refusedReadCount counts nulls only -- an empty-but-successful read is not a refusal", () => {
  assert.equal(refusedReadCount([[], [], []]), 0, "three quiet lanes, none of them refused");
  assert.equal(refusedReadCount([null, [], null]), 2);
  assert.equal(refusedReadCount([]), 0);
});

test("#2685: sharedReadOutage trips at SHARED_OUTAGE_READS, not before", () => {
  assert.equal(SHARED_OUTAGE_READS, 2, "one lane's own trouble is not evidence of GitHub's -- a second, independent one is");
  assert.equal(sharedReadOutage(SHARED_OUTAGE_READS - 1), false, "one refused read is that read's own trouble");
  assert.equal(sharedReadOutage(SHARED_OUTAGE_READS), true, "a second refused read the SAME tick is the shared shape");
  assert.equal(sharedReadOutage(SHARED_OUTAGE_READS + 3), true);
});

test("#2685: markOutageReads leaves an ordinary tick's orders untouched", () => {
  const orders = [{ causeKey: "k1", session: "ceo", prompt: "p" }];
  assert.deepEqual(markOutageReads(orders, { outage: false }), orders);
  assert.equal(markOutageReads(orders, { outage: false }), orders, "the SAME array, not a copy -- nothing downstream sees a new shape");
});

test("#2685: markOutageReads tags every order alike, without disturbing what was already there", () => {
  const orders = [{ causeKey: "k1", session: "ceo", prompt: "p1" }, { causeKey: "k2", session: "ceo", prompt: "p2" }];
  assert.deepEqual(markOutageReads(orders, { outage: true }),
    [{ ...orders[0], outageNow: true }, { ...orders[1], outageNow: true }]);
});

/**
 * THE FIXTURE ITSELF: two DIFFERENT causes, on two DIFFERENT rows, both at the delivery cap in the SAME
 * run. `escalateStuck` and `stuckRowOf`'s own tests already prove ONE stuck cause labels ONE row; what
 * neither proved is what happens to TWO, when the reason they are both stuck is one shared connectivity
 * failure rather than two genuinely unrelated rows.
 */
const CAPPED_CAUSES = [
  { session: "ceo", causeKey: "ceo/lane-backlog-unpromoted/row-101", prompt: "row #101 is not promoted" },
  { session: "ceo", causeKey: "ceo/org-stalled/row-102", prompt: "row #102 is stalled" },
];
const bothAtCap = () => new Map(CAPPED_CAUSES.map((o) => [o.causeKey, MAX_DELIVERIES]));

test("#2685 BEFORE: two causes capped for a shared reason still escalate as two, absent an outage reading", () => {
  const { stuck, outaged } = deliver(CAPPED_CAUSES, [], [], { counts: bothAtCap() });
  assert.equal(stuck.length, 2, "TODAY's shape: every capped cause is its own stuck entry");
  assert.deepEqual(outaged, [], "nothing here recognises them as sharing one cause");

  const world = seedWorld();
  for (const number of [101, 102]) world.rows.set(number, fakeRow(world, number));
  const labelled = escalateStuck(stuck, noGh, () => {});
  assert.deepEqual(labelled, [101, 102], "TWO rows labelled answer:ceo for what may be one shared outage");
  assert.deepEqual([...world.rows.values()].map((row) => row.labels), [["answer:ceo"], ["answer:ceo"]]);
});

test("#2685 AFTER: work-gate's shared-outage reading collapses the SAME two causes to ONE signal", () => {
  const outageNow = sharedReadOutage(refusedReadCount([null, [], null, null]));
  assert.equal(outageNow, true, "three of four reads refused the same tick is GitHub's own outage, not one lane's");

  const { stuck, outaged } = deliver(markOutageReads(CAPPED_CAUSES, { outage: outageNow }), [], [], { counts: bothAtCap() });
  assert.deepEqual(stuck, [], "NEITHER cause reaches escalateStuck's input -- the fix this row is about");
  assert.deepEqual(outaged, CAPPED_CAUSES.map((o) => o.causeKey), "named together, as ONE outage");

  const world = seedWorld();
  for (const number of [101, 102]) world.rows.set(number, fakeRow(world, number));
  const labelled = escalateStuck(stuck, noGh, () => {});
  assert.deepEqual(labelled, [], "ZERO rows labelled -- collapsed to one outage signal, not two stuck rows");
  assert.deepEqual([...world.rows.values()].map((row) => row.labels), [[], []], "no label was even attempted for either row");
});

test("a settled-RED pull request is an order, routed by its own session label", () => {
  const pr = { ...draft(50, RED), isDraft: false, labels: [{ name: "session:worker-capture" }] };
  const orders = decide({ prs: [pr], readyRows: [] });
  assert.deepEqual(orders.map((o: { cause: string; session: string }) => [o.cause, o.session]),
    [["pr-checks-failing", "worker-capture"]],
    "#1650 sat BLOCKED on a failing changeset while the session named on its own label was idle, and the "
    + "gate called the queue quiet -- `checksSettledGreen` returned false and nothing read it");
});

test("a RED DRAFT counts too -- it can never reach the reviewer lane, which requires green", () => {
  const orders = decide({ prs: [draft(51, RED)], readyRows: [] });
  assert.deepEqual(orders.map((o: { cause: string }) => o.cause), ["pr-checks-failing"],
    "a red draft is not 'not ready yet', it is a branch whose author stopped");
});

test("an unlabelled red pull request falls to ceo, the last rung of ownerOfPr, rather than being dropped", () => {
  const pr = { ...draft(52, RED), isDraft: false, labels: [] };
  assert.deepEqual(decide({ prs: [pr], readyRows: [], ownerlessAsk: false })
    .map((o: { session: string }) => o.session), ["ceo"]);
});

test("checks still RUNNING are not red -- an unsettled build is nobody's job yet", () => {
  const pr = { ...draft(53, PENDING), isDraft: false, labels: [{ name: "session:worker-judge" }] };
  assert.deepEqual(decide({ prs: [pr], readyRows: [] }), [],
    "waking someone to fix a build that has not finished is how a gate becomes noise");
});

test("an EMPTY ready queue with promotable backlog wakes product-manager", () => {
  const orders = decide({ prs: [], readyRows: [], promotableRows: Array.from({ length: 52 }, (_, i) => ({ number: 900 + i, labels: [{ name: "backlog" }] })) });
  assert.deepEqual(orders.map((o: { cause: string; session: string }) => [o.cause, o.session]),
    [["ready-queue-empty", "product-manager"]],
    "92 open issues, 87 backlog, ZERO ready and five engineers idle -- and the gate called it quiet");
  assert.match(orders[0].prompt, /52 unlaned backlog row/);
});

test("the order asks for judgment, never for a count", () => {
  const [order] = decide({ prs: [], readyRows: [], promotableRows: Array.from({ length: 52 }, (_, i) => ({ number: 900 + i, labels: [{ name: "backlog" }] })) });
  assert.match(order.prompt, /NOT a request to reach a count/);
  assert.match(order.prompt, /Promoting nothing and saying why\s+is a valid answer/);
  assert.doesNotMatch(order.prompt, /at least three|promote three|reach (a )?floor of/i,
    "a number here buys relabelling rather than rows -- that is what ready:audit was filed for");
});

test("a NON-empty ready queue wakes nobody to stock it -- a short queue is not an empty one", () => {
  const ready = [{ number: 30, labels: [{ name: "ready" }] }];
  const orders = decide({ prs: [], readyRows: ready, promotableRows: Array.from({ length: 52 }, (_, i) => ({ number: 900 + i, labels: [{ name: "backlog" }] })) });
  assert.ok(!orders.some((o: { cause: string }) => o.cause === "ready-queue-empty"),
    "re-prompting on a short queue is the floor by another name");
});

test("an empty ready queue with NOTHING promotable behind it wakes nobody", () => {
  assert.deepEqual(decide({ prs: [], readyRows: [], promotableRows: Array.from({ length: 0 }, (_, i) => ({ number: 900 + i, labels: [{ name: "backlog" }] })) }), [],
    "there is nothing to ask for; waking someone to stare at an empty backlog is noise");
});

test("a REFUSED backlog read is not an empty shelf -- null must never wake anyone", () => {
  assert.deepEqual(decide({ prs: [], readyRows: [], promotableRows: [] }), [],
    "a refused read reported as 'nothing promotable' would be the quiet-org error one level down");
});

test("the discriminator is the count, so the order stops once a row is promoted", () => {
  const fuller = decide({ prs: [], readyRows: [], promotableRows: Array.from({ length: 52 }, (_, i) => ({ number: 900 + i, labels: [{ name: "backlog" }] })) })[0];
  const shorter = decide({ prs: [], readyRows: [], promotableRows: Array.from({ length: 51 }, (_, i) => ({ number: 900 + i, labels: [{ name: "backlog" }] })) })[0];
  assert.notEqual(fuller.causeKey, shorter.causeKey, "a changed shelf is a new question");
  const again = decide({ prs: [], readyRows: [], promotableRows: Array.from({ length: 52 }, (_, i) => ({ number: 900 + i, labels: [{ name: "backlog" }] })) })[0];
  assert.equal(fuller.causeKey, again.causeKey, "an unchanged shelf is the same question, so the ledger stops it");
});

test("a ready row that is CLAIMED does not count as stock", () => {
  const claimed = [{ number: 31, labels: [{ name: "ready" }, { name: "in-progress" }] }];
  const orders = decide({ prs: [], readyRows: claimed, promotableRows: Array.from({ length: 52 }, (_, i) => ({ number: 900 + i, labels: [{ name: "backlog" }] })) });
  assert.ok(orders.some((o: { cause: string }) => o.cause === "ready-queue-empty"),
    "a shelf holding only claimed rows is an empty shelf to anyone looking for work");
});

const laneRow = (n: number, lane: string, extra: string[] = []) =>
  ({ number: n, labels: [{ name: "ready" }, { name: lane }, ...extra.map((e) => ({ name: e }))] });

test("a ready row goes to its LANE OWNER, not to the engineer pool", () => {
  const orders = decide({ prs: [], readyRows: [laneRow(60, "lane:ceo"), laneRow(61, "lane:orchestrator")] });
  assert.deepEqual(orders.map((o: { session: string }) => o.session), ["ceo", "orchestrator"],
    "every ready row went to `engineers` regardless of lane, and 18 of 49 open rows are lane:ceo -- "
    + "an engineer may not act on those");
});

test("lane:any and no lane are the engineer pool", () => {
  const orders = decide({ prs: [], readyRows: [laneRow(62, "lane:any"),
    { number: 63, labels: [{ name: "ready" }] }] });
  assert.deepEqual(orders.map((o: { session: string }) => o.session), ["engineers", "engineers"]);
});

test("the causeKey carries the owner, so a re-lane is a new question", () => {
  const asCeo = decide({ prs: [], readyRows: [laneRow(64, "lane:ceo")] })[0];
  const asPool = decide({ prs: [], readyRows: [laneRow(64, "lane:any")] })[0];
  assert.notEqual(asCeo.causeKey, asPool.causeKey,
    "the same row under a different owner is a different offer, and the ledger must not silence it");
});

test("a lane with backlog and nothing Ready wakes its OWNER, who alone may promote it", () => {
  const backlog = [1320, 1346, 1531].map((n) => ({ number: n, labels: [{ name: "backlog" },
    { name: "lane:ceo" }] }));
  const orders = decide({ prs: [], readyRows: [], promotableRows: backlog });
  const lane = orders.find((o: { cause: string }) => o.cause === "lane-backlog-unpromoted");
  assert.ok(lane, "nobody was asking ceo about its own lane");
  assert.equal(lane.session, "ceo");
  assert.match(lane.prompt, /#1320/);
  assert.match(lane.prompt, /nobody else may promote it/);
});

test("a lane that HAS something Ready is not asked to stock it", () => {
  const backlog = [{ number: 70, labels: [{ name: "backlog" }, { name: "lane:ceo" }] }];
  const ready = [laneRow(71, "lane:ceo")];
  const orders = decide({ prs: [], readyRows: ready, promotableRows: backlog });
  assert.ok(!orders.some((o: { cause: string }) => o.cause === "lane-backlog-unpromoted"),
    "a lane with work on the shelf does not need stocking -- that is the floor by another name");
});

test("the lane order asks for judgment, not a quota", () => {
  const backlog = [{ number: 72, labels: [{ name: "backlog" }, { name: "lane:orchestrator" }] }];
  const [order] = decide({ prs: [], readyRows: [], promotableRows: backlog })
    .filter((o: { cause: string }) => o.cause === "lane-backlog-unpromoted");
  assert.match(order.prompt, /leaving it and recording why is a valid answer/);
  assert.match(order.prompt, /leaving it and recording why\s+is a valid answer/);
  assert.match(order.prompt, /RECORD THE ANSWER ON THE ROW/);
  assert.match(order.prompt, /only in\s+your terminal is one the org cannot see/);
});

test("a Ready queue holding only LANED rows still wakes product-manager for the pool", () => {
  const ready = [laneRow(80, "lane:ceo"), laneRow(81, "lane:orchestrator")];
  const backlog = [{ number: 82, labels: [{ name: "backlog" }] }];
  const orders = decide({ prs: [], readyRows: ready, promotableRows: backlog });
  assert.ok(orders.some((o: { cause: string }) => o.cause === "ready-queue-empty"),
    "14 rows Ready read as a stocked shelf while not one was takeable by an engineer");
});

test("one unlaned row on the shelf is enough -- the pool has something to pull", () => {
  const ready = [laneRow(83, "lane:ceo"), { number: 84, labels: [{ name: "ready" }] }];
  const backlog = [{ number: 85, labels: [{ name: "backlog" }] }];
  assert.ok(!decide({ prs: [], readyRows: ready, promotableRows: backlog })
    .some((o: { cause: string }) => o.cause === "ready-queue-empty"));
});

test("the backlog it reports is the pool's too, not rows a lane owner must promote", () => {
  const backlog = [{ number: 86, labels: [{ name: "backlog" }, { name: "lane:ceo" }] },
    { number: 87, labels: [{ name: "backlog" }] }];
  const [order] = decide({ prs: [], readyRows: [], promotableRows: backlog })
    .filter((o: { cause: string }) => o.cause === "ready-queue-empty");
  assert.match(order.prompt, /1 unlaned backlog row/,
    "reporting the lane:ceo row here would ask product-manager for something only ceo may do");
});

test("a pool shelf that is empty with NO unlaned backlog wakes nobody", () => {
  const backlog = [{ number: 88, labels: [{ name: "backlog" }, { name: "lane:ceo" }] }];
  assert.ok(!decide({ prs: [], readyRows: [], promotableRows: backlog })
    .some((o: { cause: string }) => o.cause === "ready-queue-empty"),
    "there is nothing product-manager can promote; the lane order is what carries that work");
});

const blockedRow = (n: number, daysAgo: number) =>
  ({ number: n, title: `row ${n}`, updatedAt: new Date(Date.now() - daysAgo * 86_400_000).toISOString() });
/** A clock inside the first two hours of a UTC day, the only hours the order is emitted in. */
const IN_WINDOW = Date.parse("2026-10-02T00:30:00Z");

test("rows waiting on the chairman wake CEO, the only session that briefs one", () => {
  const orders = decide({ prs: [], readyRows: [], chairmanBlocked: [blockedRow(63, 4)], nowMs: IN_WINDOW });
  assert.deepEqual(orders.map((o: { cause: string; session: string }) => [o.cause, o.session]),
    [["chairman-blocked", "ceo"]]);
  assert.match(orders[0].prompt, /#63/);
});

test("nothing waiting on the chairman wakes nobody", () => {
  assert.deepEqual(decide({ prs: [], readyRows: [], chairmanBlocked: [], nowMs: IN_WINDOW }), []);
});

test("the order tells ceo to CLEAR a stale label, or the count stops meaning anything", () => {
  const [order] = decide({ prs: [], readyRows: [], chairmanBlocked: [blockedRow(63, 4)], nowMs: IN_WINDOW });
  assert.match(order.prompt, /take the label off/);
  assert.match(order.prompt, /four days unread/);
});


/** The order must not name the primary checkout, and it must name some other directory: an order that names nothing sends the engineer to ask a human. */
const HOST_REPOS = "/home/agent/repos";
const HOST_PRIMARY = `${HOST_REPOS}/a11y-witness`;

/**
 * The host as `launchGate` reads it: the primary's `.git` is a DIRECTORY, and any other checkout under the
 * repos directory is a linked worktree whose `.git` is a FILE. Every direct child counts as a checkout so a
 * named directory the fixture had never heard of is judged, not waved through as "outside any checkout"
 * (`launchCheckoutOf` returns null there and `primaryLaunchRefusal` then says nothing).
 */
const HOST_FS = {
  exists: (path: string) => /^\/home\/agent\/repos\/[^/]+\/\.git$/.test(path),
  isDirectory: (path: string) => path === `${HOST_PRIMARY}/.git`,
  read: () => "",
};

const claimOrderPrompt = () => {
  const orders = decide({ prs: [], readyRows: [{ number: 9001, title: "t", labels: [] }] }) as
    { cause: string, prompt: string }[];
  return (orders.find((o) => o.cause === "ready-row-unclaimed") as { prompt: string }).prompt;
};

/**
 * THE ORDER AS THE ENGINEER READS IT (#2405): the gate leaves the launch directory to `wake.ts`, which knows who
 * took the order, so the sentence #2237 pins is asserted on what `addressed` delivers to a standing session whose
 * `role-<you>` worktree exists. `work-gate-engineer-order-paths.test.ts` pins the branch where it does not.
 */
const deliveredClaimOrder = () => addressed({ session: "engineers", prompt: claimOrderPrompt() }, "worker-tooling",
  { exists: () => true });

/**
 * THE LAUNCH DIRECTORY THE ORDER NAMES: the first absolute path in it, the order as `addressed` delivers it. "First" is a convention this test imposes -- an order that names the
 * primary at all, even to forbid it, must name its own directory BEFORE it -- and it is what lets a reworded
 * order that instructs the primary go red here without this file pinning a spelling of the wrong sentence.
 * @param prompt the order as the engineer reads it
 */
const namedLaunchDirectory = (prompt: string) =>
  /\/home\/agent\/repos\/[^\s`),;]+/.exec(prompt)?.[0] ?? null;

test("#2237 DONE-WHEN 1: the ready-row order does not instruct the launch `launchGate` refuses", () => {
  assert.doesNotMatch(deliveredClaimOrder(), /from the primary checkout/i,
    "row-claim, pr-open and row-file all refuse a launch from the primary checkout (#1352)");
});

test("#2237 DONE-WHEN 2+3: it names a launch directory, and `launchGate` accepts the one it names", () => {
  const dir = namedLaunchDirectory(deliveredClaimOrder());
  assert.ok(dir !== null, "the order must say where to run the command, or the engineer stops and asks");
  assert.ok(launchCheckoutOf(dir, HOST_FS) !== null, `${dir} must be a checkout, else the refusal below is vacuous`);
  assert.equal(primaryLaunchRefusal("row-claim", { cwd: dir, fs: HOST_FS }), null,
    `the order sends the engineer to ${dir}, and launchGate refuses it`);
});

test("#2237: POSITIVE CONTROL -- the same decider DOES refuse the primary, so the acceptance above can go red", () => {
  const refusal = primaryLaunchRefusal("row-claim", { cwd: HOST_PRIMARY, fs: HOST_FS });
  assert.match(refusal ?? "", /^row-claim: REFUSED -- launched from \/home\/agent\/repos\/a11y-witness, which is not a linked worktree/);
  assert.equal(primaryLaunchRefusal("row-claim", { cwd: `${HOST_REPOS}/role-worker-tooling`, fs: HOST_FS }), null);
});

test("#2237 DONE-WHEN 4: both flags stay named -- row-claim refuses when given only one", () => {
  const prompt = claimOrderPrompt();
  assert.match(prompt, /--branch=agent\/<slug>-9001/);
  assert.match(prompt, /--worktree=\.\.\/wt-9001/);
});


test("comparablePrFiles reads gh's own shape: a file list is objects carrying a path", () => {
  assert.deepEqual(comparablePrFiles([{ number: 9, changedFiles: 2,
    files: [{ path: "a.ts" }, { path: "b.ts" }] }]),
  [{ number: 9, changedFiles: 2, files: ["a.ts", "b.ts"], closes: [], held: false }]);
});

test("#2101 comparablePrFiles reads the declaration off the body gh already returns, never a second call", () => {
  assert.deepEqual(comparablePrFiles([
    { number: 2077, changedFiles: 1, files: [{ path: "a.ts" }], body: "Closes #2076\n\nsome prose" },
    { number: 2084, changedFiles: 1, files: [{ path: "a.ts" }], body: "Closes: none -- a trunk revert" },
    { number: 2085, changedFiles: 1, files: [{ path: "a.ts" }], body: "See #2076 for context." },
  ]).map((p: { number: number, closes: number[] }) => [p.number, p.closes]),
  [[2077, [2076]], [2084, []], [2085, []]],
  "an opt-out and a bare mention declare NO row, so neither can exclude one");
});

/** `gh`'s answer for an open list of `n` pull requests; only what `readPrs` looks at (`files` and `changedFiles`) is present. */
const openList = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ number: i + 1, files: [], changedFiles: 0 })));
const limitOf = (args: string[]) => Number(args[args.indexOf("--limit") + 1]);

test("#3674 an open list with room left in its first page is ONE call, at the narrow limit", () => {
  for (const openCount of [0, 1, OPEN_PRS_FIRST_PAGE - 1]) {
    const calls: string[][] = [];
    const prs = readPrs((args: string[]) => { calls.push(args); return openList(openCount); });
    assert.equal(calls.length, 1, `${openCount} open: the first page was not full, so it is the whole list and nothing is asked twice`);
    assert.equal(limitOf(calls[0]), OPEN_PRS_FIRST_PAGE);
    assert.equal(prs?.length, openCount);
  }
});

test("#3674 a FULL first page is asked again at the limit, so no pull request falls out of the list silently", () => {
  const calls: string[][] = [];
  const prs = readPrs((args: string[]) => { calls.push(args); return openList(limitOf(args) === OPEN_PRS_LIMIT ? 35 : OPEN_PRS_FIRST_PAGE); });
  assert.deepEqual(calls.map(limitOf), [OPEN_PRS_FIRST_PAGE, OPEN_PRS_LIMIT]);
  assert.equal(prs?.length, 35, "the list is the wide read's, 35 pull requests, never the 20 of a page that may have been cut");
  assert.ok(calls.every((args) => args.slice(0, 4).join(" ") === "pr list --state open"), "both are the open list, nothing else");
});

test("#3674 a refused second read is null, never the first page standing in for a list that may be cut", () => {
  const prs = readPrs((args: string[]) => {
    if (limitOf(args) === OPEN_PRS_LIMIT) throw new Error("gh exited non-zero with empty stdout");
    return openList(OPEN_PRS_FIRST_PAGE);
  });
  assert.equal(prs, null, "#1286: a list that could not be read whole is refused, and the callers keep refused apart from empty");
  assert.ok(OPEN_PRS_FIRST_PAGE < OPEN_PRS_LIMIT, "a first page as wide as the limit would make the second read the same call");
});

test("#3674 the census states the narrow open list, the widening and the per-repository `pr list` reads, and the unconditional count has not moved", () => {
  assert.equal(GH_READS.unconditional.length, 14, "the widening is conditional, so no unconditional read was added");
  assert.ok(GH_READS.unconditional[0].includes("--limit 20"), "the first unconditional read is the narrow open list");
  assert.match(GH_READS.conditionalOnFullOpenPage, /--limit 100.*first page/);
  assert.match(GH_READS.perOtherCodeRepositoryOpenList, /readLanes/);
  assert.match(GH_READS.perOtherCodeRepositoryMergedList, /readElsewherePrs/);
});

test("#2101 `body` rides on readPrs's existing field list -- another field, never another call", () => {
  const calls: string[][] = [];
  readPrs((args: string[]) => { calls.push(args); return "[]"; });
  assert.equal(calls.length, 1);
  assert.match(calls[0].join(" "), /changedFiles,body/);
});

const edgeRow = (n: number, ...blockers: number[]) =>
  ({ number: n, labels: [{ name: "in-progress" }], blockedBy: { nodes: blockers.map((number) => ({ number, state: "OPEN" })) } });


test("#2493 `held` comes off the `labels` readPrs already returns, and only a `hold:` label is a hold", () => {
  const raw = (labels: string[]) => [{ number: 2376, changedFiles: 1, files: [{ path: "a.ts" }],
    body: "Closes #2359", labels: labels.map((name) => ({ name })) }];
  assert.equal(comparablePrFiles(raw(["hold:product-manager", "session:worker-1"]))[0].held, true);
  assert.equal(comparablePrFiles(raw(["session:worker-1", "ready"]))[0].held, false);
  assert.equal(comparablePrFiles(raw([]))[0].held, false);
  const calls: string[][] = [];
  readPrs((args: string[]) => { calls.push(args); return "[]"; });
  assert.match(calls[0].join(" "), /,labels,/, "the field is already on the call");
});

test("#2493 blockersFromRows answers from the open rows already read, and `null` for a row it never read", () => {
  const blockersOf = blockersFromRows([edgeRow(2359, 2399, 7), edgeRow(2360)]);
  assert.deepEqual(blockersOf(2359), [2399, 7]);
  assert.deepEqual(blockersOf(2360), [], "read, and nothing blocks it");
  assert.equal(blockersOf(9999), null, "not read: unknown, which the rule reads as not excluded");
  assert.equal(blockersFromRows(null)(2359), null);
});


test("#2084 `reviewDecision` rides on readPrs's existing field list -- another field, never another call", () => {
  const calls: string[][] = [];
  readPrs((args: string[]) => { calls.push(args); return "[]"; });
  assert.equal(calls.length, 1, "one call, or the field stopped being free");
  assert.match(calls[0].join(" "), /reviewDecision/,
    "`pr-review-blocked` goes silently empty without it, and an empty cause looks exactly like a healthy queue");
});


test("a row shelved on a declared blockedBy wait is named by ITS OWN reason, not a PR-overlap claim", () => {
  const waiting = { number: 1852, labels: [{ name: "ready" }],
    blockedBy: { nodes: [{ number: 1883, state: "OPEN" }, { number: 1878, state: "OPEN" }] } };
  const orders = decide({ prs: [], readyRows: [waiting],
    promotableRows: [{ number: 800, labels: [{ name: "backlog" }] }], prFiles: [] });
  const [shelf] = orders.filter((o: { cause: string }) => o.cause === "ready-queue-empty");
  assert.match(shelf.prompt, /1 unlaned row\(s\) blocked \(#1852: blocked by #1883, #1878 -- declared on the row/);
  assert.doesNotMatch(shelf.prompt, /B4-blocked behind an open pull request/,
    "prFiles is empty -- there is no PR to overlap with, so nothing may claim one blocked it");
});

/**
 * WHY A WINDOW NEEDS MORE THAN AN OFF SWITCH. `ceo` announced a capture-free window for #63's history
 * purge and told `orchestrator` to hold the fleet; thirty minutes later two fresh agent branches had been
 * pushed, because the fleet has a hold and the work tick does not. Step 2 force-pushes a rewritten
 * history, so any branch created after the rewrite is stranded.
 *
 * And stopping the timer would have stranded them just as surely: the two drafts already open still
 * needed a reviewer verdict and a ready-marking to LAND. So the test that matters here is the pair --
 * what a drain withholds, and what it must keep delivering.
 */
const inFlight = () => [draft(1705, GREEN), { number: 1706, isDraft: true, isCrossRepository: false, headRefOid: HEAD,
  statusCheckRollup: GREEN, author: { login: "worker-tooling" }, labels: [],
  comments: [{ body: `Review of #1706 at \`${HEAD}\`, by reviewer: convinced` }] }];

test("a drain withholds every START cause, so nothing new is taken on", () => {
  const orders = decide({ prs: [], readyRows: [{ number: 90, labels: [{ name: "ready" }] }],
    promotableRows: [{ number: 91, labels: [{ name: "backlog" }] }], drain: true });
  assert.deepEqual(orders.map((o: { cause: string }) => o.cause), [],
    "a row claimed after the rewrite is a branch the force-push strands");
});

test("a drain still delivers the FINISH causes -- work in flight must be able to land", () => {
  const causes = decide({ prs: inFlight(), readyRows: [], drain: true })
    .map((o: { cause: string }) => o.cause).sort();
  assert.deepEqual(causes, ["draft-awaiting-verdict", "draft-convinced-not-ready"],
    "the two open drafts needed a verdict and a ready-marking; a stopped tick strands both");
});

test("chairman-blocked survives a drain -- it is the WINDOW'S OWN subject", () => {
  const orders = decide({ prs: [], readyRows: [], chairmanBlocked: [blockedRow(63, 4)], drain: true, nowMs: IN_WINDOW });
  assert.deepEqual(orders.map((o: { cause: string }) => o.cause), ["chairman-blocked"],
    "during a transfer the chairman is the one doing the work; silencing their brief silences the "
    + "thing the drain exists to serve");
});

test("drain OFF changes nothing, so the flag cannot cost anything when it is not set", () => {
  const state = { prs: inFlight(), readyRows: [{ number: 90, labels: [{ name: "ready" }] }],
    promotableRows: [{ number: 91, labels: [{ name: "backlog" }] }] };
  assert.deepEqual(decide({ ...state }), decide({ ...state, drain: false }));
});


test("the drain switch is a FILE, because turning a window on and off is an ssh away", () => {
  assert.equal(DRAIN_MARKER, join(homeHostConfig().stateDir ?? "", "drain"),
    "it sits beside the wake ledger: one directory holds the org's runtime state");
  assert.equal(draining("/some/marker", () => true), true);
  assert.equal(draining("/some/marker", () => false), false);
});

testEach("an order names its session, cause, key and prompt", [
  {
    name: "nothing fired and rows are open -- the org is stalled and ceo is told",
    order: () => stalledOrder({ orders: [], openRows: 56 }),
    session: "ceo",
    sessionMessage: "a management question, not a queue one",
    cause: "org-stalled",
    key: "discriminator",
    keyValue: "56",
    keyMessage: "the count, so a tracker that moved is a new question",
    prompt: /NOT the org being finished/,
    promptMessage: "the whole point is distinguishing an empty queue from an unreachable one",
    check: () => {},
  },
  {
    name: "#2027: the session holding a row whose blockers have ALL closed is named and woken",
    order: () => blockerClearedOrders([heldRow(1908, "worker-capture",
      { blockedBy: { nodes: [{ number: 1948, state: "CLOSED" }, { number: 1926, state: "CLOSED" }] } })], TODAY)[0],
    session: "worker-capture",
    sessionMessage: "the holder, not the pool -- nobody else can act on it",
    cause: "blocker-cleared",
    key: "causeKey",
    keyValue: "worker-capture/blocker-cleared/row-1908/1926.1948",
    keyMessage: "keyed on the CLEARED SET and sorted, so the same clearing is one question however GitHub orders it",
    prompt: /#1926, #1948/,
    promptMessage: "the prompt names what cleared, so no turn re-derives it",
    check: () => {},
  },
  {
    name: "#2139: an UNCLAIMED row whose declared blockers have ALL closed reaches product-manager",
    order: () => unclaimedBlockerClearedOrders([backlogRow(1998,
      { blockedBy: { nodes: [{ number: 1993, state: "CLOSED" }, { number: 1972, state: "CLOSED" }] } })], TODAY)[0],
    session: "product-manager",
    sessionMessage: "promotion is that session's call -- agent-practices makes it first reader for rows and promotions",
    cause: "unclaimed-blocker-cleared",
    key: "causeKey",
    keyValue: "product-manager/unclaimed-blocker-cleared/row-1998/1972.1993",
    keyMessage: "keyed on the CLEARED SET and sorted, so the same clearing is one question however GitHub orders it",
    prompt: /#1998 \(a row whose blocker closed\)/,
    promptMessage: "the order names the row",
    check: (order: any) => {
      assert.match(order?.prompt ?? "", /#1972, #1993/,
        "and what cleared, so no woken turn re-derives it -- the prompt carries the answer, not the question");
    },
  },
], (scenario) => {
  const order = scenario.order();
  assert.equal(order?.session, scenario.session, scenario.sessionMessage);
  assert.equal(order?.cause, scenario.cause);
  assert.equal((order as any)?.[scenario.key], scenario.keyValue, scenario.keyMessage);
  assert.match(order?.prompt ?? "", scenario.prompt, scenario.promptMessage);
  scenario.check(order);
});

test("it stays silent whenever ANY other cause fired", () => {
  assert.equal(stalledOrder({ orders: [{ cause: "ready-row-unclaimed" }], openRows: 56 }), null,
    "one order anywhere means some cause can still reach the org");
});

test("an EMPTY tracker is not a stall -- it is the one silence that is healthy", () => {
  assert.equal(stalledOrder({ orders: [], openRows: 0 }), null,
    "an org with no open rows has finished; paging for that teaches people to ignore the page");
});

test("a REFUSED read is not an empty tracker, and must not be read as either state", () => {
  assert.equal(stalledOrder({ orders: [], openRows: null }), null,
    "#1286's rule: null is 'could not ask', and guessing a stall from it would page on a gh outage");
});

test("org-stalled is a JUDGMENT cause and a START cause, and both matter", () => {
  assert.ok(CAUSES.includes("org-stalled"), "it must be in CAUSES or worker-profile refuses it at run time");
  assert.ok(START_CAUSES.includes("org-stalled"),
    "a drain makes the org idle ON PURPOSE -- a switch that fires during a transfer window is one people "
    + "learn to ignore");
});

test("a convinced verdict from a REVIEWER carries the ready-flip as an action", () => {
  const at = [{ body: "Review of #7 at `abc12345`, by `reviewer`: convinced." }];
  const [order] = decide({ prs: [draft(7, GREEN, at)], readyRows: [] }) as { cause: string,
    action?: { kind: string, pr: number } }[];
  assert.equal(order.cause, "draft-convinced-not-ready");
  assert.deepEqual(order.action, { kind: "ready", pr: 7 },
    "the gate parsed this verdict already -- waking a session to re-read it is the turn being removed");
});

test("a verdict the opener did not attribute, or one the AUTHOR signed, still wakes a human", () => {
  const unattributed = [{ body: "Review of #7 at `abc12345`: convinced." }];
  const [anon] = decide({ prs: [draft(7, GREEN, unattributed)], readyRows: [] }) as { cause: string,
    action?: unknown }[];
  assert.equal(anon.cause, "draft-convinced-not-ready", "it is still the same cause");
  assert.equal(anon.action, undefined, "but the gate does not arm a draft on an unsigned verdict");

  const selfSigned = [{ body: "Review of #7 at `abc12345`, by `worker-judge`: convinced." }];
  const [own] = decide({ prs: [draft(7, GREEN, selfSigned)], readyRows: [] }) as { action?: unknown }[];
  assert.equal(own.action, undefined, "an author cannot mark their own draft ready by reviewing it");
});

/**
 * An open draft pull request in the fake code host's world, for the gate to flip.
 * @param world the fake code host's world the pull request is put in
 * @param number the number of the pull request to open
 */
const draftPull = (world: ReturnType<typeof seedWorld>, number: number) => {
  world.pulls.set(number, { number, body: "", headRefName: `agent/draft-${number}`, labels: [], isDraft: true, armed: false, merged: false, mergedAt: null, createdAt: "2026-10-01T00:00:00Z", comments: [] });
  return world.pulls.get(number)!;
};

test("performActions does the work and wakes nobody", () => {
  const world = seedWorld();
  const pull = draftPull(world, 7);
  const lines: string[] = [];
  const orders = [{ session: "product-manager", cause: "draft-convinced-not-ready",
    action: { kind: "ready", pr: 7 } }];
  const { delivered, performed } = performActions(orders, noGh, (line: string) => lines.push(line));
  assert.equal(pull.isDraft, false, "the code host was asked to mark the pull request ready, and it is");
  assert.deepEqual(world.calls, ["readQueueEjection a11ign/a11ign#7", "markPullReady #7"], "it asks whether a person holds it (HEY-305), then makes the one call the session would have run");
  assert.equal(performed, 1);
  assert.deepEqual(delivered, [], "nothing left to deliver, so no session is woken for it");
  assert.match(lines.join(""), /DID ready pr-7/, "and the tick log says what the gate did on its own");
});

test("a FAILED action falls back to the session, and says why", () => {
  const world = seedWorld();
  const pull = draftPull(world, 7);
  world.failures.set("markPullReady", new Error("gh: not authorised"));
  const lines: string[] = [];
  const orders = [{ session: "product-manager", cause: "draft-convinced-not-ready", prompt: "...",
    action: { kind: "ready", pr: 7 } }];
  const { delivered, performed } = performActions(orders, noGh, (line: string) => lines.push(line));
  assert.equal(performed, 0);
  assert.equal(pull.isDraft, true, "and the pull request is still a draft");
  assert.deepEqual(delivered, [{ session: "product-manager", cause: "draft-convinced-not-ready",
    prompt: "..." }], "the original order is delivered, with the spent action stripped off it");
  assert.match(lines.join(""), /COULD NOT ready pr-7: .*not authorised.*delivering to product-manager/);
});

test("an order with no action passes through untouched", () => {
  const orders = [{ session: "reviewer", cause: "draft-awaiting-verdict", causeKey: "k" }];
  const { delivered, performed } = performActions(orders, () => { throw new Error("must not be called"); });
  assert.equal(performed, 0);
  assert.deepEqual(delivered, orders, "every other cause still reaches its session exactly as before");
});

/**
 * ONLY A CHECK THAT CAN HOLD THE PULL REQUEST COUNTS AS RED.
 *
 * MEASURED 2026-09-19: `main`'s branch protection requires exactly one check, `required_status_checks:
 * ["gate"]`, and `gate` is an aggregator whose `needs` names the nine jobs that matter. `sweep` lives in
 * `auto-arm.yml` and is in nobody's `needs` -- it went red on #1750 at 14:34Z, the gate woke
 * `worker-capture` to "fix the cause on that branch", and #1750 MERGED FOUR MINUTES LATER at 14:38:46Z.
 * The check was genuinely red; the wake could never have been useful.
 * @param entries the check runs as a `[name, conclusion]` pair each
 */
const rollupOf = (entries: [string, string][]) => entries.map(([name, conclusion]) => ({
  __typename: "CheckRun", name, status: "COMPLETED", conclusion,
}));

test("a red check that cannot block the merge wakes nobody", () => {
  const pr = { number: 1750, isDraft: false, isCrossRepository: false, headRefOid: "7a9d8340aaaaaaaa", author: { login: "x" },
    labels: [{ name: "session:worker-capture" }], comments: [],
    statusCheckRollup: rollupOf([["gate", "SUCCESS"], ["ts / run", "SUCCESS"], ["sweep", "FAILURE"]]) };
  const orders = decide({ prs: [pr], readyRows: [], required: ["gate"] }) as { cause: string, session: string }[];
  assert.deepEqual(orders.filter((o) => o.session === "worker-capture" || o.cause === "pr-checks-failing"), [],
    "sweep is in nobody's needs -- #1750 merged four minutes after this exact wake was sent");
  assert.deepEqual(orders.map((o) => [o.cause, o.session]), [["draft-awaiting-verdict", "reviewer-1750"]],
    "a11ign#3597: and the reviewer IS asked, which an unrequired red check no longer prevents");
});


test("a PR carrying none of the required checks is not reported as red", () => {
  const pr = { number: 99, isDraft: false, isCrossRepository: false, headRefOid: "aaaaaaaabbbbbbbb", author: { login: "x" },
    labels: [], comments: [], statusCheckRollup: rollupOf([["sweep", "FAILURE"]]) };
  assert.deepEqual(decide({ prs: [pr], readyRows: [], required: ["gate"] }), []);
});

/**
 * #1916: a superseded run's CANCELLED check is NO VERDICT while the replacement still runs (#1007's ruling).
 * The fixture is #1924's head `c0864658`, 2026-09-22: the required `gate` exists ONLY in the cancelled run
 * 35717172571, and the live run 35717174536's `ts / run` is still in progress.
 * @param live the live run's check entries, as GitHub reports them
 */
const cancelledGateWhile = (live: Record<string, unknown>) => ({ number: 1924, isDraft: false,
  headRefOid: "c0864658aaaaaaaa", author: { login: "x" }, labels: [{ name: "session:worker-capture" }],
  comments: [], statusCheckRollup: [
    { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "CANCELLED",
      detailsUrl: "https://github.com/a11ign/a11ign/actions/runs/35717172571/job/1" },
    { __typename: "CheckRun", name: "ts / run", detailsUrl: "https://github.com/a11ign/a11ign/actions/runs/35717174536/job/2",
      ...live },
  ] });

test("a CANCELLED required check wakes nobody while another run on the head is still going -- #1916", () => {
  const pr = cancelledGateWhile({ status: "IN_PROGRESS", conclusion: null });
  assert.deepEqual(decide({ prs: [pr], readyRows: [], required: ["gate"] }), [],
    "#1914 and #1924 both went CLEAN minutes after this exact wake was sent");
  assert.deepEqual(decide({ prs: [pr], readyRows: [], required: null }), [],
    "and the unreadable-required path agrees");
});


test("a real FAILURE beside a CANCELLED one is red even while something runs -- #1916", () => {
  const running = [{ name: "ts / run", status: "IN_PROGRESS" }];
  const cancelled = { name: "gate", status: "COMPLETED", conclusion: "CANCELLED" };
  const failed = { name: "changeset", status: "COMPLETED", conclusion: "FAILURE" };
  assert.equal(redOnlyBySupersededRun([cancelled], [cancelled, ...running]), true);
  assert.equal(redOnlyBySupersededRun([cancelled, failed], [cancelled, failed, ...running]), false,
    "only a cancellation is no-verdict; a failure has answered");
  assert.equal(redOnlyBySupersededRun([cancelled], [cancelled]), false, "nothing running: the last word");
  assert.equal(redOnlyBySupersededRun([], running), false, "no red at all is not this function's case");
});

/**
 * #2400: A HOLD IS AN ANSWER. #2376 carried `hold:product-manager` on purpose; the hold turned `deliberateRefusals`
 * red and `gate` with it, and the gate ordered `product-manager` to fix a cause it had itself placed -- 35 times,
 * then `needs:chairman`. The fixture is that PR's shape: no `session:` label and nobody else to name, so (#2941) the order would go to `ceo` -- and a hold
 * by ANY session is the answer for a PR nobody owns, which is what keeps #2376 quiet now that `product-manager` is not the addressee.
 */
const HELD_RED = [["deliberateRefusals", "FAILURE"], ["gate", "FAILURE"], ["ts / run", "SUCCESS"]] as [string, string][];
const heldPr = (labels: string[], checks: [string, string][] = HELD_RED) => ({ number: 2376, isDraft: true,
  headRefOid: "b7fd42fe00000000", author: { login: "x" }, labels: labels.map((name) => ({ name })), comments: [],
  statusCheckRollup: rollupOf(checks) });
const failingOrders = (pr: unknown, required: string[] | null) =>
  (decide({ prs: [pr], readyRows: [], required }) as { cause: string, session: string, causeKey: string, prompt: string }[])
    .filter((o) => o.cause === "pr-checks-failing");

test("a PR red ONLY from its addressee's own hold generates no failing-checks order -- #2400", () => {
  for (const required of [["gate"], null]) {
    assert.deepEqual(failingOrders(heldPr(["hold:product-manager"]), required), [],
      `hold:product-manager and only deliberateRefusals + gate red (required=${JSON.stringify(required)})`);
  }
});


/**
 * #2709: THE HOLD'S OWN RED MUST NOT BLOCK THE REVIEW QUESTION EITHER. `redOnlyFromHoldOf` (above) already
 * excuses a hold's own manufactured red from `pr-checks-failing`, keyed to ONE session -- the addressee.
 * `reviewableHead` asks a different question ("can anyone be asked for a verdict yet") and has no
 * addressee, so it needs the unkeyed form: ANY `hold:` label, not just a session-matching one. The fixture
 * is PR #2649's live shape: held by `orchestrator`, which is also its own `session:` label (so
 * `failingChecksOrder` reads the hold as its own answer and stays out of the way, the same as #2400's
 * fixture above), `deliberateRefusals` and `gate` red, everything else green.
 * @param checks the status checks of the PR, as `[name, conclusion]` pairs
 */
const holdOwnPr = (checks: [string, string][] = HELD_RED) => ({ number: 2649, isDraft: false,
  headRefOid: "2649cafe00000000", author: { login: "x" },
  labels: [{ name: "session:orchestrator" }, { name: "hold:orchestrator" }], comments: [],
  statusCheckRollup: rollupOf(checks) });

test("#2709: a hold's own manufactured red does not block the review question", () => {
  assert.equal(reviewableHead(holdOwnPr()), "2649cafe00000000",
    "settled green apart from the hold's own two jobs -- the review question can be asked");

  const [order, ...rest] = decide({ prs: [holdOwnPr()], readyRows: [] }) as { cause: string, session: string }[];
  assert.equal(rest.length, 0);
  assert.equal(order?.cause, "draft-awaiting-verdict",
    "end to end: draftOrder/perPullRequestOrders asks for a verdict rather than returning null at "
    + "`if (!head) return null`");
  assert.equal(order?.session, "reviewer-2649");

  assert.deepEqual(shouldBeMergingPrs([holdOwnPr()], null), [],
    "a hold must keep stopping the merge -- mergeCandidates/greenUnheldPrs are unaffected by this fix");
});

test("#2709: a hold does not excuse a REAL red check outside HOLD_RED_JOBS from the review question", () => {
  const realRed: [string, string][] = [...HELD_RED, ["changeset", "FAILURE"]];
  assert.equal(reviewableHead(holdOwnPr(realRed)), null,
    "a genuine failure beside the hold's own two jobs still blocks the review question");
  const orders = decide({ prs: [holdOwnPr(realRed)], readyRows: [] }) as { cause: string }[];
  assert.ok(!orders.some((o) => o.cause === "draft-awaiting-verdict"),
    "no reviewer is asked while a real check is red");
});


test("the expensive question is asked only when something is red", () => {
  const green = { statusCheckRollup: rollupOf([["gate", "SUCCESS"]]) };
  const red = { statusCheckRollup: rollupOf([["gate", "FAILURE"]]) };
  const pending = { statusCheckRollup: [{ __typename: "CheckRun", name: "gate", status: "IN_PROGRESS" }] };
  assert.equal(anyChecksRed([green, pending]), false, "a healthy tick never pays the fourth call");
  assert.equal(anyChecksRed([green, red]), true);
  assert.equal(anyChecksRed([]), false);
});

/**
 * #2117: THE `pr-checks-failing` PROMPT CARRIES WHEN THE FAILING RUN STARTED AND WHETHER `main` MOVED
 * SINCE -- A FACT, NEVER A PREDICATE. #2087 (2026-09-23): the gate held `startedAt` and threw it away, and two
 * sessions reached opposite readings of one PR. The fixture is the row's own open-check.
 */
const RED_CI = { name: "ci", status: "COMPLETED", conclusion: "FAILURE", startedAt: "2026-09-23T09:07:00Z" };
const REAL_RED_DRAFT = {
  number: 2087, isDraft: true, isCrossRepository: false, headRefOid: "06a5230817c14f3f6dedf986c7d722201e1333eb",
  statusCheckRollup: [RED_CI],
  author: { login: "worker-judge" }, comments: [], labels: [{ name: "session:worker-judge" }],
};
const TIP_AFTER = { sha: "b08d5486bcafe0000", date: "2026-09-23T09:15:13Z" };
const TIP_BEFORE = { sha: "a1a1a1a1bcafe0000", date: "2026-09-23T09:00:00Z" };
type Order = { cause: string, prompt: string, session: string, subject: string, discriminator: string,
  causeKey: string };
const redOrder = (baseTip?: { sha: string, date: string } | null, pr: object = REAL_RED_DRAFT) =>
  (decide({ prs: [pr], readyRows: [], baseTip }) as Order[]).find((o) => o.cause === "pr-checks-failing") as Order;

test("the pr-checks-failing prompt states when the failing run started", () => {
  const order = redOrder(TIP_AFTER);
  assert.ok(order.prompt.includes("2026-09-23T09:07:00Z"), `the start time is in the prompt: ${order.prompt}`);
});

test("the prompt says main HAS moved when its tip is dated after the run started", () => {
  const { prompt } = redOrder(TIP_AFTER);
  assert.match(prompt, /`main` has MOVED since/);
  assert.ok(prompt.includes("b08d5486"), "it names the tip so a reader can `git log` it");
  assert.doesNotMatch(prompt, /has NOT moved/);
});

test("the prompt says main has NOT moved when its tip is no later than the run's start", () => {
  const { prompt } = redOrder(TIP_BEFORE);
  assert.match(prompt, /`main` has NOT moved since/);
  assert.doesNotMatch(prompt, /has MOVED/);
});

test("an unread tip or a missing start time is UNKNOWN, never `has not moved`", () => {
  for (const baseTip of [null, undefined]) {
    const { prompt } = redOrder(baseTip);
    assert.match(prompt, /NOT READ this tick[^]*UNKNOWN/, "an unread tip is not evidence that main stood still");
    assert.doesNotMatch(prompt, /has NOT moved|has MOVED/);
  }
  const noStart = { ...REAL_RED_DRAFT, statusCheckRollup: [{ name: "ci", status: "COMPLETED", conclusion: "FAILURE" }] };
  const { prompt } = redOrder(TIP_AFTER, noStart);
  assert.match(prompt, /carried no start time[^]*UNKNOWN/);
  assert.doesNotMatch(prompt, /has NOT moved|has MOVED/);
});

test("the start quoted is the NEWEST failing check's, so `moved since` holds for every red check", () => {
  const two = { ...REAL_RED_DRAFT, statusCheckRollup: [
    { name: "gate", status: "COMPLETED", conclusion: "FAILURE", startedAt: "2026-09-23T09:07:00Z" },
    { name: "ts / run", status: "COMPLETED", conclusion: "FAILURE", startedAt: "2026-09-23T09:20:00Z" },
    { name: "lint", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-09-23T09:30:00Z" }] };
  const { prompt } = redOrder(TIP_AFTER, two);
  assert.ok(prompt.includes("2026-09-23T09:20:00Z"), "a green check's later start is not the failing run's");
  assert.match(prompt, /has NOT moved/, "the tip at 09:15 precedes the 09:20 failing run");
});

test("the base having moved changes NO predicate: same session, subject, discriminator, causeKey", () => {
  const strip = (o: Order) => ({ ...o, prompt: "" });
  const baseline = strip(redOrder(null));
  for (const baseTip of [TIP_AFTER, TIP_BEFORE, undefined]) {
    assert.deepEqual(strip(redOrder(baseTip)), baseline);
  }
  assert.deepEqual([baseline.cause, baseline.session, baseline.subject, baseline.discriminator],
    ["pr-checks-failing", "worker-judge", "pr-2087", "06a52308"]);
  assert.equal(baseline.causeKey, "worker-judge/pr-checks-failing/pr-2087/06a52308");
  const green = { ...REAL_RED_DRAFT, statusCheckRollup: [{ ...RED_CI, conclusion: "SUCCESS" }] };
  assert.equal(redOrder(TIP_AFTER, green), undefined, "a green PR gets no red order however far main moved");
});

/**
 * #3005: A RED PULL REQUEST THAT TURNS CONFLICTED AT THE SAME HEAD IS A NEW CAUSE. #2990 sat 63 minutes at one
 * `pr-checks-failing` key (delivered six times, owner idle) because a conflicting branch gets no `pull_request` run, so
 * the head and the red never changed while the work went from "fix the check" to "rebase".
 */
const MERGEABLE_2087 = { ...REAL_RED_DRAFT, mergeStateStatus: "BLOCKED", mergeable: "MERGEABLE" };
const CONFLICTING_2087 = { ...REAL_RED_DRAFT, mergeStateStatus: "DIRTY", mergeable: "CONFLICTING" };
const MERGEABLE_KEY = "worker-judge/pr-checks-failing/pr-2087/06a52308";

test("#3005 a red CONFLICTING pull request is ordered with a prompt that names the conflict first", () => {
  const order = redOrder(null, CONFLICTING_2087);
  assert.equal(order.cause, "pr-checks-failing");
  assert.equal(order.session, "worker-judge", "same owner: only the cause changed");
  assert.match(order.prompt, /conflict/i);
  assert.ok(order.prompt.indexOf("CONFLICTS") < order.prompt.indexOf("WHICH FIX"), "the rebase is named before the triage");
  assert.doesNotMatch(redOrder(null, MERGEABLE_2087).prompt, /conflict/i, "POSITIVE CONTROL: a mergeable red PR says nothing of it");
});

test("#3005 the conflicted key differs from the mergeable key, and the mergeable key is today's literal", () => {
  assert.equal(redOrder(null, MERGEABLE_2087).causeKey, MERGEABLE_KEY, "a conflict-free red PR keeps its key byte for byte");
  assert.equal(redOrder(null, REAL_RED_DRAFT).causeKey, MERGEABLE_KEY, "and so does one that carries no merge fields at all (UNKNOWN)");
  assert.equal(redOrder(null, CONFLICTING_2087).causeKey, `${MERGEABLE_KEY}/conflicting`);
});

test("#3005 through deliver: an order sent at the mergeable key is sent again once the PR conflicts at the same head", () => {
  const atCap = new Map([[MERGEABLE_KEY, MAX_DELIVERIES]]);
  const quiet = () => { throw new Error("nothing may be typed into a session in this test"); };
  const before = deliver([redOrder(null, MERGEABLE_2087)], [], [], { counts: atCap, run: quiet });
  assert.equal(before.stuck.length, 1, "POSITIVE CONTROL: at the cap the mergeable key is stuck, as in #2990");
  const after = deliver([redOrder(null, CONFLICTING_2087)], [], [], { counts: atCap, run: quiet });
  assert.deepEqual(after.stuck, [], "the same head, now conflicted, is a fresh key with a fresh count");
});

test("the prompt names BOTH regimes and chooses neither", () => {
  for (const baseTip of [TIP_AFTER, TIP_BEFORE, null]) {
    const { prompt } = redOrder(baseTip);
    assert.match(prompt, /stale merge ref[^]*PUSH or `update-branch`/, "regime 1: a push clears it");
    assert.match(prompt, /`gh run rerun` reuses the same merge ref and cannot clear it/);
    assert.match(prompt, /could not ASK[^]*`gh run rerun`[^]*nothing to push/, "regime 2: a re-run clears it");
    assert.match(prompt, /does not choose/, "and it says so, naming what decides");
    assert.match(prompt, /what the failing assertion names/);
  }
});

test("readBaseTip reads main's tip from the code host, and fails OPEN and LOUDLY on every unusable answer", () => {
  const world = seedWorld();
  world.gate.mainTip = TIP_AFTER;
  assert.deepEqual(readBaseTip(noGh), TIP_AFTER);
  const logged: string[] = [];
  const log = (line: string) => logged.push(line);
  world.failures.set("mainTipOf", new Error("HTTP 403\nrate limit"));
  assert.equal(readBaseTip(noGh, log), null);
  assert.match(logged[0], /CANNOT READ main's tip[^]*HTTP 403/);
  world.failures.clear();
  world.gate.mainTip = null;
  assert.equal(readBaseTip(noGh, log), null);
  world.gate.mainTip = { sha: "abc", date: "yesterday" };
  assert.equal(readBaseTip(noGh, log), null,
    "an unparseable date must not be compared -- NaN > NaN is false, which would read as `not moved`");
  world.gate.mainTip = { date: TIP_AFTER.date } as never;
  assert.equal(readBaseTip(noGh, log), null);
  for (const sha of ["", "not-a-sha", "abc", 12345]) {
    world.gate.mainTip = { sha, date: TIP_AFTER.date } as never;
    assert.equal(readBaseTip(noGh, log), null,
      `a tip whose sha is ${JSON.stringify(sha)} is unusable, so the prompt says UNKNOWN rather than quoting a blank`);
  }
});

test("the tip is read ONLY on a red tick, and declared in GH_READS beside requiredCheckNames", () => {
  const world = seedWorld();
  let reads = 0;
  let tip: typeof TIP_AFTER | null = TIP_AFTER;
  const countedTip = () => { reads += 1; return tip; };
  Object.defineProperty(world.gate, "mainTip", { get: countedTip, set: (value) => { tip = value; }, configurable: true });
  const green = { ...REAL_RED_DRAFT, statusCheckRollup: [{ ...RED_CI, conclusion: "SUCCESS" }] };
  assert.equal(baseTipWhenRed([green], noGh), null);
  assert.equal(baseTipWhenRed([], noGh), null);
  assert.equal(reads, 0, "a healthy tick pays nothing");
  assert.deepEqual(baseTipWhenRed([REAL_RED_DRAFT], noGh), TIP_AFTER);
  assert.equal(reads, 1, "a red tick pays exactly one call");
  assert.ok(GH_READS.conditionalOnRedBase.includes("readBaseTip"));
  assert.ok(!GH_READS.unconditional.some((r: string) => r.includes("readBaseTip")), "never unconditional");
});

/**
 * FAILING OPEN IN SILENCE IS INDISTINGUISHABLE FROM NEVER HAVING WORKED -- #2106.
 *
 * `requiredCheckNames` returned `null` on EVERY tick from the day #1750 shipped until 2026-09-23, and the only sign was a bare `gh: Not Found (HTTP 404)` on stderr beside an exit 0. Four days of a dead optimisation.
 * There was never a correctness bug: the fallback counts every check, so no red pull request went unreported. What was lost is the saving, and nothing said so.
 *
 * THE TEST DRIVES THE UNREADABLE CASE AND ASSERTS BOTH HALVES, because `null` alone is what the old code already did. Only the report is new, and a test that checked the `null` would pass against the defect.
 * Which endpoints the code host asks, how it unions the rulesets' lists and what its own report quotes are the plugin's (`plugins/github/rows/required-contexts.test.ts`, moved there with the reader, #5020 and #2331).
 */
const requiredWithLog = () => {
  const lines: string[] = [];
  const required = requiredCheckNames(noGh, (line) => { lines.push(line); });
  return { required, lines };
};

test("requiredCheckNames: the contexts the code host reads are returned and say NOTHING; none readable is null with ONE report that names what the gate does about it -- #2106, #2331, #5020", () => {
  const world = seedWorld();
  world.gate.requiredChecks = ["gate", "verify"];
  const healthy = requiredWithLog();
  assert.deepEqual(healthy.required, ["gate", "verify"], "the successful read is unchanged");
  assert.deepEqual(healthy.lines, [], "a gate that CAN read the contexts says NOTHING: the report cannot become tick noise on a healthy gate");
  for (const [name, contexts] of Object.entries({ "no source gives a list": null, "an EMPTY required set": [] })) {
    world.gate.requiredChecks = contexts;
    const unreadable = requiredWithLog();
    assert.equal(unreadable.required, null, `${name}: unknown, never [] (which would read as "nothing blocks a merge")`);
    assert.equal(unreadable.lines.length, 1, name);
    assert.match(unreadable.lines[0], /^CANNOT READ the required checks: /, name);
    assert.match(unreadable.lines[0], /Falling back to EVERY check on the head/, `${name}: the consequence is part of the report`);
  }
});

/**
 * `fleet-gated` ROUTES WORK; IT DOES NOT HIDE IT.
 *
 * The label's own definition on GitHub is "Acceptance needs the fleet or the lab; ORCHESTRATOR RUNS IT".
 * `NOT_PICKABLE` was read as a property of the ROW, so the label that says whose work it is also hid the
 * row from that session -- and `laneBacklogOrders` iterated lanes, which routed rows do not have.
 *
 * MEASURED 2026-09-19 with the fleet 10/10 ready, consistent, zero recoveries: `orchestrator` idle,
 * seven `lane:orchestrator` rows open, ZERO visible to the cause. Twelve `fleet-gated` rows in total.
 * And the deadlock that keeps it that way: #914 -- "a nightly fleet capture batch for every fleet-gated
 * row" -- is itself `fleet-gated`.
 * @param n the row's issue number
 * @param extra further label names the row carries
 */
const gated = (n: number, ...extra: string[]) => ({ number: n,
  labels: [{ name: "backlog" }, { name: "fleet-gated" }, ...extra.map((name) => ({ name }))] });

test("a fleet-gated row belongs to the pool of one now, and reaches it -- #1828, narrowed by #2506", () => {
  const orders = decide({ prs: [], readyRows: [], promotableRows: [gated(914), gated(1296)] });
  const forRow914 = orders.filter((o: { cause: string, subject: string }) =>
    o.cause === "lane-backlog-unpromoted" && o.subject === "row-914");
  assert.deepEqual(forRow914.map((o: { session: string }) => o.session).sort(),
    ["orchestrator"],
    "#914 -- the row that would AUTOMATE draining the pile -- must reach the pool's member");
  for (const order of forRow914 as { prompt: string }[]) {
    assert.match(order.prompt, /#914/);
    assert.match(order.prompt, /ROUTES rather than blocks/);
    assert.match(order.prompt, /fleet:status/, "and it must not read as the fleet being broken");
  }
});

test("THE POOL'S VIEW IS UNCHANGED: no engineer is offered a fleet-gated row", () => {
  assert.deepEqual(ownerOf(gated(914)), ["orchestrator"]);
  assert.equal(ownerOf({ number: 1, labels: [{ name: "backlog" }] }), null, "unlaned is the pool");
  const orders = decide({ prs: [], readyRows: [], promotableRows: [gated(914)] });
  assert.ok(!orders.some((o: { session: string }) => o.session === "product-manager"),
    "a routed row is not an empty shelf being refilled -- the pool's count must not see it");
  assert.ok(!orders.some((o: { session: string }) => !["orchestrator"].includes(o.session)),
    "and a fleet-gated row's orders never name anyone outside its own pool");
});

test("a LANE beats a routing label, because only one of them is access control", () => {
  assert.equal(ownerOf(gated(1, "lane:ceo")), "ceo");
  assert.equal(ownerOf(gated(2, "lane:orchestrator")), "orchestrator");
});

test("routing says WHOSE the work is, never that it can start", () => {
  const read = (rows: unknown[]) => {
    const got = readPromotableRows(() => connectionOf(rows as FakeRow[]));
    assert.ok(got !== null, "the fixture read must not be refused");
    return got;
  };
  assert.deepEqual(read([gated(914)]).map((r: { number: number }) => r.number), [914]);
  assert.deepEqual(read([gated(1042, "blocked")]), [], "blocked hides it from its owner too");
  assert.deepEqual(read([gated(44, "epic")]), [], "an epic is a container, not work, for anyone");
  assert.deepEqual(read([gated(1567, "in-progress")]), [], "and a claimed row is somebody's already");
});

test("NOT_PICKABLE now names meta too (#1804), and NOT_STARTABLE is still derived from it", () => {
  assert.deepEqual(NOT_PICKABLE, ["blocked", "fleet-gated", "epic", "disputed", "decision",
    "awaiting-merge", "review-only", "meta", "in-progress"], "the POOL's view moved once, on purpose");
  assert.deepEqual(NOT_STARTABLE,
    NOT_PICKABLE.filter((n: string) => !(n in ROUTED_TO) && n !== "decision"));
  assert.ok(!NOT_STARTABLE.includes("fleet-gated"));
  assert.ok(!NOT_STARTABLE.includes("decision"), "a decision must still reach whoever owns it");
  assert.ok(NOT_STARTABLE.includes("blocked"), "routing subtracts only what it routes");
  assert.ok(NOT_STARTABLE.includes("meta"), "a meta row is not routed, so it stays excluded for everyone");
});

test("a backlog+meta row is not promotable (#1804): #20 stopped re-asking a settled judgment", () => {
  const read = (rows: unknown[]) => {
    const got = readPromotableRows(() => connectionOf(rows as FakeRow[]));
    assert.ok(got !== null, "the fixture read must not be refused");
    return got;
  };
  const dailyReport = { number: 20, labels: [{ name: "backlog" }, { name: "meta" }] };
  assert.deepEqual(read([dailyReport]), [], "a container/process row has no Region/Acceptance to promote");
});

testEach("a backlog row carrying needs:chairman is not promotable (#2604): nobody but the chairman can move it", [
  { name: "needs:chairman (#2604)", label: CHAIRMAN_LABEL, stock: "a needs:chairman row is not stock" },
  { name: "parked (#2653)", label: PARKED_LABEL, stock: "a parked row is not stock" },
], (scenario) => {
  const base = [{ name: "backlog" }, { name: "lane:any" }];
  const shelved = { number: 9001, labels: [...base, { name: scenario.label }], blockedBy: { nodes: [] } };
  const startable = { number: 9002, labels: base, blockedBy: { nodes: [] } };
  assert.deepEqual(promotableNumbers([shelved]), [], scenario.stock);
  assert.deepEqual(promotableNumbers([startable]), [9002], "the row without the label is counted exactly as before");
  assert.deepEqual(promotableNumbers([shelved, startable]), [9002], "only the labelled row of a mixed shelf is dropped");
});

test("a backlog row carrying parked is not promotable (#2653): `ceo` schedules it when its prerequisite phase is done", () => {
  const base = [{ name: "backlog" }, { name: "lane:any" }];
  const parked = { number: 9001, labels: [...base, { name: PARKED_LABEL }], blockedBy: { nodes: [] } };
  const startable = { number: 9002, labels: base, blockedBy: { nodes: [] } };

  const causes = (rows: unknown[]) => decide({ prs: [], readyRows: [],
    promotableRows: readPromotableRows(() => connectionOf(rows as FakeRow[])) ?? [] })
    .map((o: { cause: string }) => o.cause);
  const parkedCeo = { number: 9003, labels: [{ name: "backlog" }, { name: "lane:ceo" }, { name: PARKED_LABEL }] };
  const unparkedCeo = { ...parkedCeo, labels: [{ name: "backlog" }, { name: "lane:ceo" }] };
  assert.deepEqual(causes([parked, parkedCeo]), [], "a shelf of only parked rows asks nobody to promote anything");
  assert.ok(causes([unparkedCeo]).includes("lane-backlog-unpromoted"), "the lane owner is asked about an unparked row");
  assert.ok(causes([startable]).includes("ready-queue-empty"), "product-manager is asked about an unparked pool row");
});

test("a row carrying answer:<session> is not promotable (#1899): it is already routed to whoever owes "
  + "the answer, not unpickable and not unlaned", () => {
  const read = (rows: unknown[]) => {
    const got = readPromotableRows(() => connectionOf(rows as FakeRow[]));
    assert.ok(got !== null, "the fixture read must not be refused");
    return got;
  };
  const answerCeo = { number: 1889, labels: [{ name: "backlog" }, { name: `${ANSWER_PREFIX}ceo` }] };
  const answerOrchestrator = { number: 1878,
    labels: [{ name: "backlog" }, { name: "lane:any" }, { name: `${ANSWER_PREFIX}orchestrator` }] };
  assert.deepEqual(read([answerCeo]), [], "routed to ceo for the answer -- not the pool's to promote");
  assert.deepEqual(read([answerOrchestrator]), [],
    "answer: excludes it even alongside lane:any, which alone would not");

  const plain = { number: 1900, labels: [{ name: "backlog" }] };
  assert.deepEqual(read([plain]).map((r: { number: number }) => r.number), [1900],
    "a row with no answer: label must still promote exactly as before");

  const orders = decide({ prs: [], readyRows: [], promotableRows: read([answerCeo, answerOrchestrator]) });
  assert.deepEqual(orders, [], "both rows are already correctly parked -- the shelf is genuinely empty");
});


test("the gate's read count is counted, not remembered", () => {
  assert.equal(GH_READS.unconditional.length, 14,
    "if you add or remove an unconditional read, this number and every comment quoting it move together");
  assert.ok(!("conditionalOnSilence" in GH_READS),
    "nothing is conditional on silence any more -- the second open-rows read was deleted");
  assert.ok(!("conditionalOnEmptyShelf" in GH_READS), "no read is conditional on the shelf any more -- the epics ride the all-open read");
  const openRead: string[][] = [];
  readOpenRows((args: string[]) => { openRead.push(args); return "[]"; });
  assert.match(openRead[0][openRead[0].indexOf("--json") + 1], /subIssuesSummary/, "or epicRowsOf would find no epic to be finished");
  assert.match(openRead[0][openRead[0].indexOf("--json") + 1], /createdAt/, "or the tick cannot tell a filing from a stateless row");
  assert.ok(GH_READS.conditionalOnRed.includes("requiredCheckNames"));
  assert.ok(GH_READS.conditionalOnClaimedRows.includes("--label in-progress"),
    "the page must be the claimed rows and nothing else -- a full-population comments read is the cost "
    + "this cause was told not to buy");
  assert.ok(GH_READS.conditionalOnClaimedRows.includes("readClaimedRowComments"));
  assert.ok(GH_READS.unconditional.some((r) => r.includes("readTrunkRed")));
  assert.ok(GH_READS.conditionalOnRedTrunk.includes("readTrunkRed"));
});

/**
 * A DECLARED WAIT DROPS OUT, AND COMES BACK BY ITSELF.
 *
 * THE PROPERTY THAT MATTERS IS NOT THE HIDING -- `blocked` already hides. It is that nobody has to
 * REMEMBER to un-hide. `blocked` is a claim with no referent, so only a human re-reading the row can
 * clear it, which is why 11 rows carried it on 2026-09-19 with several waiting on conditions that had
 * long since become true.
 *
 * AND NO NEW CAUSE IS NEEDED, which is the strongest evidence this is the right seam: when the condition
 * clears, the row re-enters the population, the owner's COUNT changes, the causeKey changes, the wake
 * ledger's dedupe no longer matches, and the EXISTING cause fires. It composes with what is there
 * instead of adding a parallel mechanism beside it.
 * @param n the row's issue number
 * @param extra further fields merged into the row
 */
const waitingRow = (n: number, extra: Record<string, unknown>) => ({ number: n,
  labels: [{ name: "backlog" }, { name: "lane:ceo" }], ...extra });

test("a row waiting on an OPEN blocker leaves its owner's backlog, and returns when it closes", () => {
  const open = [waitingRow(5, { blockedBy: { nodes: [{ number: 1772, state: "OPEN" }] } })];
  const closed = [waitingRow(5, { blockedBy: { nodes: [{ number: 1772, state: "CLOSED" }] } })];
  const read = (rows: unknown[]) => {
    const got = readPromotableRows(() => connectionOf(rows as FakeRow[]));
    assert.ok(got !== null, "a fixture read is never refused -- `?? []` here would hide a real refusal");
    return got;
  };

  assert.deepEqual(read(open), [], "while #1772 is open the row is not startable");
  assert.equal(read(closed)?.length, 1, "and the moment it closes the row is back -- nobody un-hid it");

  assert.deepEqual(decide({ prs: [], readyRows: [], promotableRows: read(open) }), []);
  const [order] = decide({ prs: [], readyRows: [], promotableRows: read(closed) }) as
    { session: string, causeKey: string }[];
  assert.equal(order.session, "ceo");
  assert.match(order.causeKey, /lane-backlog-unpromoted\/row-5/,
    "keyed on the ROW (#1799), so one row's judgment is not reopened when another row moves");
});

test("a row waiting on a DATE stops re-prompting its owner until that date", () => {
  const row = [waitingRow(1234, { body: "Not-before: 2026-09-21" })];
  const read = (today: string) => {
    const orig = Date.now;
    Date.now = () => new Date(`${today}T12:00:00Z`).getTime();
    try {
      const got = readPromotableRows(() => connectionOf(row));
      assert.ok(got !== null, "a fixture read is never refused");
      return got;
    } finally { Date.now = orig; }
  };
  assert.deepEqual(read("2026-09-19"), [], "silent on the 19th and the 20th");
  assert.equal(read("2026-09-21")?.length, 1, "and back on the day itself, with no human involved");
});

test("a waiting READY row is SHELVED with its reason, never silently dropped", () => {
  const ready = [{ number: 7, labels: [{ name: "ready" }],
    blockedBy: { nodes: [{ number: 1772, state: "OPEN" }] } }];
  const { offerable, blocked } = partitionUnclaimed(ready, []);
  assert.deepEqual(offerable, []);
  assert.equal(blocked.length, 1);
  assert.match(blocked[0].reason, /blocked by #1772 .*clears itself/,
    "the shelf line must name the blocker, or it is the referent-less claim again");
});

test("A CORRECTLY WAITING QUEUE IS NOT A STALL -- the dead man's switch must not cry wolf", () => {
  const allWaiting = [{ number: 1, blockedBy: { nodes: [{ number: 9, state: "OPEN" }] } },
    { number: 2, body: "Not-before: 2099-01-01" }];
  assert.equal(openRowState(allWaiting)?.reachable, 0,
    "zero REACHABLE rows, so nothing to be stalled about");
  assert.equal(stalledOrder({ orders: [], openRows: 0 }), null);

  const oneReachable = [...allWaiting, { number: 3 }];
  assert.equal(openRowState(oneReachable)?.reachable, 1);
  assert.equal(stalledOrder({ orders: [], openRows: 1 })?.cause, "org-stalled");
});

test("a REFUSED read is still refused, not read as a queue with nothing reachable", () => {
  assert.equal(openRowState(null), null);
  assert.equal(openRowState(undefined), null, "a missing read is refused, not an empty tracker");
  assert.equal(openRowState("not an array" as unknown as unknown[]), null);
  assert.equal(stalledOrder({ orders: [], openRows: null }), null);
  assert.deepEqual(openRowState([]),
    { reachable: 0, waiting: { dates: [], blocked: [], answers: [], total: 0 } });
});

test("a REFUSED open-rows read reaches the switch as null, and the switch says it could not ask", () => {
  const lines: string[] = [];
  const log = (line: string) => { lines.push(line); };
  assert.deepEqual(deadMansSwitch({ orders: [], drain: false, openRows: null, log }), [],
    "a refused read produces no order -- it is not evidence of a stall either way");
  assert.match(lines.join(""), /CANNOT ASK whether the org is stalled/,
    "a refused read must not be reported as a quiet queue, the same rule `main` applies to the other lanes");

  const empty: string[] = [];
  assert.deepEqual(deadMansSwitch({ orders: [], drain: false, openRows: [],
    log: (line: string) => { empty.push(line); } }), []);
  assert.deepEqual(empty, [], "an empty tracker is the org being finished, not the gate being blind");

  const [order] = deadMansSwitch({ orders: [], drain: false, openRows: [{ number: 3 }], log }) as
    { cause: string, discriminator: string }[];
  assert.equal(order?.cause, "org-stalled");
  assert.equal(order?.discriminator, "1", "the reachable count is the discriminator, derived not re-read");
});

test("main hands the switch the UN-COALESCED read, not the `?? []` one", () => {
  const source = workGateSource();
  const calls = [...source.matchAll(/deadMansSwitch\(\{[^}]*\}\)/g)].map(([text]) => text);
  const name = calls.map((c) => c.match(/openRows:\s*(\w+)/)?.[1]).find(Boolean) ?? "";
  assert.ok(name, `main must pass openRows into the switch; found ${JSON.stringify(calls)}`);
  assert.match(source, new RegExp(`const \\{[^}]*\\b${name}\\b[^}]*\\} = readLanesAfterOutageCheck\\(\\);`),
    `${name} must be the raw read -- a \`?? []\` here reads a gh outage as a healthy silent org (#1286)`);
  assert.match(source, /openRowsRead: readOpenRows\(read\),/,
    "the wave hands back readOpenRows' own answer, `null` for a refusal, never coalesced inside it");
  assert.equal(source.match(/rows\(\)\.openRowsOf\(\{ limit: OPEN_ROWS_LIMIT,/g)?.length, 1,
    "the gate asked for the same 500 open rows twice; the second was a strict subset of the first");
  assert.equal(OPEN_ROWS_LIMIT, 500, "and the limit it asks at is the 500 the fold and the cost census name");
});

test("the one read returns BOTH halves: what could move, and what is stopping the rest", () => {
  const rows = [{ number: 1931, body: "Not-before: 2099-01-01" }, { number: 3 },
    { number: 1926, blockedBy: { nodes: [{ number: 1918, state: "OPEN" }] } }];
  const state = openRowState(rows);
  assert.equal(state?.reachable, 1, "the count is unchanged -- a waiting row is still not startable");
  assert.equal(state?.waiting.total, 2, "and now the gate can also SAY what the other two are waiting on");
});

test("waitingBreakdown groups by date, sorts earliest first, and ignores CLOSED blockers", () => {
  const breakdown = waitingBreakdown([
    { number: 600, body: "Not-before: 2026-09-28" },
    { number: 1889, body: "## Not-before: 2026-09-23" },
    { number: 1931, body: "Not-before: 2026-09-23" },
    { number: 42, blockedBy: { nodes: [{ number: 9, state: "CLOSED" }] } },
    { number: 1926, blockedBy: { nodes: [{ number: 1918, state: "OPEN" }] } },
  ], "2026-09-22");
  assert.deepEqual(breakdown.dates, [{ date: "2026-09-23", numbers: [1889, 1931] },
    { date: "2026-09-28", numbers: [600] }], "ISO dates sort lexically, so [0] is the earliest");
  assert.deepEqual(breakdown.blocked, [{ number: 1926, on: [1918] }]);
  assert.equal(breakdown.total, 4, "four of the five rows wait -- the closed blocker's does not");
});

/**
 * "The org is stalled" and "the org is waiting until tomorrow" are different facts, and used to produce the identical page.
 */
const stalledWaiting = () => waitingBreakdown([
  { number: 1931, body: "Not-before: 2026-09-23" }, { number: 1889, body: "Not-before: 2026-09-23" },
  { number: 1663, body: "Not-before: 2026-09-23" }, { number: 1042, body: "Not-before: 2026-09-23" },
  { number: 1520, body: "Not-before: 2026-09-28" }, { number: 600, body: "Not-before: 2026-09-28" },
  { number: 1926, blockedBy: { nodes: [{ number: 1918, state: "OPEN" }] } },
  { number: 1756, blockedBy: { nodes: [{ number: 1931, state: "OPEN" }] } },
], "2026-09-22");

testEach("org-stalled NAMES the waiting conditions, grouped, with the earliest date called out", [
  { name: "the totals", pattern: /8 of the 16 open row\(s\) carry a machine-readable waiting condition/,
    msg: "the totals a reader needs before opening the tracker at all" },
  { name: "the date group", pattern: /4 not before 2026-09-23 \(#1931 #1889 #1663 #1042\)/,
    msg: "grouped by date and naming the rows -- `describeWaiting`'s wording, not a second copy of it" },
  { name: "the second date group", pattern: /2 not before 2026-09-28 \(#1520 #600\)/, msg: undefined },
  { name: "the earliest date", pattern: /THE EARLIEST IS 2026-09-23/,
    msg: "the date the org un-stalls by itself is the one fact that decides whether this is an incident" },
  { name: "blockedBy", pattern: /#1926 blocked by #1918; #1756 blocked by #1931/,
    msg: "`blockedBy` is GitHub's own edge and the prompt never mentioned it before #1935" },
  { name: "self-clearing", pattern: /sustain itself across a date boundary/,
    msg: "self-clearing is weaker than it reads: #1931's done-when needed a merge that could not happen" },
], (scenario) => {
  const prompt = stalledOrder({ orders: [], openRows: 8, waiting: stalledWaiting() })?.prompt ?? "";
  assert.match(prompt, scenario.pattern, scenario.msg);
});

test("org-stalled NAMES the waiting conditions, grouped, with the earliest date called out: the key counts the reachable rows", () => {
  assert.equal(stalledOrder({ orders: [], openRows: 8, waiting: stalledWaiting() })?.causeKey, "ceo/org-stalled/8",
    "the key stays the REACHABLE count: a date clearing moves a row into it, so it re-fires already");
});

test("no row carries a waiting condition -- the unexplained-stall wording survives untouched", () => {
  for (const order of [stalledOrder({ orders: [], openRows: 20 }),
    stalledOrder({ orders: [], openRows: 20, waiting: waitingBreakdown([{ number: 3 }], "2026-09-22") })]) {
    const prompt = order?.prompt ?? "";
    assert.match(prompt, /NOTHING IS REACHABLE/);
    assert.match(prompt, /`blocked`, `fleet-gated`, `epic`, a lane, a claim/,
      "the labels-and-lanes enumeration is still the right answer when nothing declares a wait");
    assert.match(prompt, /READ THE BACKLOG AND SAY WHY/);
    assert.doesNotMatch(prompt, /waiting condition|not before|blocked by #/,
      "a paragraph saying '0 rows are waiting' is noise on the page that matters most");
  }
});

/**
 * AN EPIC WITH NO CHILDREN IS WORK NOBODY HAS FILED -- the third instance of one defect.
 *
 *   `fleet-gated`  not the pool's | IS orchestrator's         -- fixed, ROUTED_TO
 *   `blocked`      not startable  | a claim with no referent  -- fixed, blockedBy/Not-before
 *   `epic`         not pickable   | NOBODY HAS FILED THIS YET -- this
 *
 * MEASURED 2026-09-20, and it is why the chairman found six engineers idle on a healthy fleet: 40 open
 * rows, 0 ready, 0 open PRs, ONE claimable row -- and that one titled "Human:" because it needs the
 * chairman. Meanwhile 17 open epics, 16 with zero sub-issues, nine also `fleet-gated`. #34 is the
 * plainest: "Sixteen built cases have never been captured." The org had not run out of work; it had run
 * out of FILED work, and no cause could tell the difference.
 * A recorded blocker is a waiting condition, not an unfiled epic, and ignoring it makes a session that declined correctly look like one ignoring its orders.
 * @param n the epic's issue number
 * @param total how many sub-issues the epic has
 */
const epic =(n: number, total = 0) => ({ number: n, title: `epic ${n}`,
  labels: [{ name: "backlog" }, { name: "epic" }], subIssuesSummary: { total, completed: 0 } });

test("an epic with no sub-issues is unfiled work; one with children is a real container", () => {
  assert.deepEqual(unfiledEpics([epic(34), epic(1317, 10)]).map((e) => e.number), [34],
    "#1317 has ten children and is doing its job; #34 has none and is hiding capture work");
  assert.deepEqual(unfiledEpics([]), []);
  assert.deepEqual(unfiledEpics(undefined as never), []);
});

test("it fires only when the shelf is EMPTY", () => {
  assert.deepEqual(epicOrders([epic(34)], [{ number: 9 }]), [], "work on the shelf outranks filing more");
  const [order] = epicOrders([epic(34)], []) as { session: string, cause: string, discriminator: string }[];
  assert.equal(order.cause, "epic-unfiled");
  assert.equal(order.session, "product-manager", "filing is product-manager's lane");
  assert.equal(order.discriminator, "34", "keyed on the epic itself, not the shelf depth");
});

test("the epic is the discriminator: filing an unrelated epic must not move another's causeKey", () => {
  const before = epicOrders([epic(34), epic(29), epic(31)], []) as
    { causeKey: string, discriminator: string }[];
  const after = epicOrders([epic(34), epic(29)], []) as { causeKey: string, discriminator: string }[];
  const keyFor = (orders: { discriminator: string, causeKey: string }[], n: number) =>
    orders.find((o) => o.discriminator === String(n))?.causeKey;
  assert.equal(keyFor(before, 34), keyFor(after, 34),
    "#34's own causeKey must survive #31 being filed, or JUDGMENT_TTL_MS can never protect it");
  assert.equal(keyFor(before, 29), keyFor(after, 29), "same for #29");
  assert.equal(keyFor(after, 31), undefined, "#31 is filed now -- its own order should be gone");
});

test("one order per unfiled epic, capped", () => {
  const many = Array.from({ length: MAX_ROW_ORDERS_PER_TICK + 3 }, (_, i) => epic(i + 1));
  assert.equal(epicOrders(many, []).length, MAX_ROW_ORDERS_PER_TICK,
    "a deep unfiled backlog still recruits product-manager once per tick, not once per epic");
});

test("a fully-filed backlog of epics says nothing at all", () => {
  assert.deepEqual(epicOrders([epic(1317, 10), epic(2, 3)], []), []);
  assert.deepEqual(epicOrders([], []), [], "and no epics at all is not a finding either");
});

test("the prompt points at the fleet, because that is where the idle capacity is", () => {
  const [order] = epicOrders([epic(34)], []) as { prompt: string }[];
  assert.match(order.prompt, /fleet-gated` epic is where the idle capacity is/);
  assert.match(order.prompt, /--parent 34/, "the epic->child link must be DATA, not prose");
  assert.match(order.prompt, /leaving it whole and recording why is a valid answer/,
    "some epics are correctly whole; a cause that demands splits would manufacture bad rows");
  assert.match(order.prompt, /READ ITS OWN RECENT COMMENTS FIRST/,
    "a durable answer already on the epic must not be re-derived from scratch");
});

test("#4042: the epics are the open rows labelled epic, read from the all-open list and not by a call of their own", () => {
  const rows = [epic(34), { number: 7, title: "row", labels: [{ name: "backlog" }] }, doneEpic(2899, 13)];
  assert.deepEqual(epicRowsOf(rows).map((e: { number: number }) => e.number), [34, 2899]);
  assert.deepEqual(epicRowsOf([]), [], "a refused all-open read is [] upstream, and no epic is invented from it");
});

test("epic-unfiled is classified in all three registries", () => {
  assert.ok(CAUSES.includes("epic-unfiled"));
  assert.ok(START_CAUSES.includes("epic-unfiled"),
    "splitting an epic MANUFACTURES work, which is what a drain window exists to stop");
});

/**
 * A QUESTION ONE SESSION OWES ANOTHER, SAID IN A FIELD RATHER THAN A SENTENCE.
 *
 * MEASURED OVERNIGHT 2026-09-20: `orchestrator` needed a ruling from `product-manager`, wrote the
 * question as a COMMENT on #914, and nothing in this org reads comments. It asked FIVE TIMES over 6.5
 * hours. `product-manager`'s own reply: "I should have confirmed sooner rather than let five asks go
 * unanswered since 01:55Z." Both behaved correctly; the escalation path simply had no mechanism behind
 * it, so it ran at the speed of someone happening to look.
 *
 * A LABEL AND NOT AN ASSIGNEE, decided by data: `repos/:o/:r/assignees` returns FOUR accounts which the
 * EIGHT sessions share, so an assignee structurally cannot say WHICH session owes the answer.
 * @param n the row's issue number
 * @param session the session the bare label names as owing the answer
 */
const owedRow = (n: number, session: string) => ({ number: n,
  labels: [{ name: "backlog" }, { name: `${ANSWER_PREFIX}${session}` }] });

test("a row labelled answer:<session> wakes THAT session, not the pool", () => {
  const [order] = answerOrders([owedRow(914, "product-manager")]) as
    { session: string, cause: string, prompt: string }[];
  assert.equal(order.session, "product-manager");
  assert.equal(order.cause, "answer-owed");
  assert.match(order.prompt, /#914/);
  assert.match(order.prompt, /remove its `answer:product-manager` label/,
    "removing the label IS the act of answering -- there must be no second state to maintain");
});

test("two sessions owing answers get one order each, never one combined", () => {
  const owed = answersOwed([owedRow(1, "ceo"), owedRow(2, "product-manager"), owedRow(3, "ceo")]);
  assert.deepEqual([...owed.keys()].sort(), ["ceo", "product-manager"]);
  assert.deepEqual(owed.get("ceo")?.map((r: { number: number }) => r.number), [1, 3]);
  assert.equal(answerOrders([owedRow(1, "ceo"), owedRow(2, "product-manager")]).length, 2);
});

test("EACH ROW IS ITS OWN QUESTION, so answering one does not re-ask the others", () => {
  const both = answerOrders([owedRow(1, "ceo"), owedRow(2, "ceo")]) as { causeKey: string }[];
  assert.deepEqual(both.map((o) => o.causeKey),
    ["ceo/answer-owed/row-1", "ceo/answer-owed/row-2"]);
  const after = answerOrders([owedRow(1, "ceo")]) as { causeKey: string }[];
  assert.equal(after[0].causeKey, both[0].causeKey,
    "row 1's key is UNCHANGED by row 2 being answered -- that is the whole point");
});

test("a bare `answer:` names no session and is ignored", () => {
  assert.equal(answersOwed([{ number: 1, labels: [{ name: "answer:" }] }]).size, 0);
  assert.equal(answersOwed([{ number: 1, labels: [{ name: "answer: " }] }]).size, 0);
});

test("rows owing nobody an answer produce nothing", () => {
  assert.deepEqual(answerOrders([{ number: 1, labels: [{ name: "backlog" }] }]), []);
  assert.deepEqual(answerOrders([]), []);
  assert.deepEqual(answerOrders(undefined as never), []);
});

test("it is delivered BEFORE every other cause", () => {
  const orders = decide({ prs: [], readyRows: [], promotableRows: [],
    answerOwed: [owedRow(914, "product-manager")] }) as { cause: string }[];
  assert.equal(orders[0].cause, "answer-owed");
});

test("answer-owed is a WAKE cause and a FINISH cause, unlike the other three", () => {
  assert.ok(CAUSES.includes("answer-owed"));
  assert.ok(!START_CAUSES.includes("answer-owed"), "a drain must not withhold an answer someone waits on");
});

/**
 * #2711: THE NATURAL NEIGHBOUR OF `answerOrders`. That cause wakes the NAMED session to answer; a bare
 * label with nothing posted since gives the addressee no way to tell a real question from a mistake, so
 * this wakes the row's own HOLDER instead, to post the question or remove the label. Live evidence:
 * `worker-2632` added `answer:ceo` to its own PR #2649 twice with no comment either time.
 * @param n the row's issue number
 * @param holder the session that holds the row
 * @param owed the session named by the bare `answer:` label
 */
const holderRow = (n: number, holder: string, owed: string) => ({ number: n,
  labels: [{ name: `${SESSION_PREFIX}${holder}` }, { name: `${ANSWER_PREFIX}${owed}` }] });
type TimelineEvent = { event: "labeled" | "unlabeled" | "commented"; label?: string; at: string };
/**
 * Row `number` in the fake code host's world, with the label events and comments of its timeline at the times given.
 * @param number the row's issue number
 * @param events the label events and comments of its timeline, each with its time
 */
const timelineOf = (number: number, ...events: TimelineEvent[]) => {
  const world = seedWorld();
  const row = fakeRow(world, number);
  world.rows.set(number, row);
  world.gate.events.set(number, events.filter((e) => e.event !== "commented").map((e) => ({ event: e.event as "labeled" | "unlabeled", label: e.label!, actor: null, at: e.at })));
  for (const e of events.filter((candidate) => candidate.event === "commented")) row.comments.push({ id: world.nextCommentId++, body: "", createdAt: e.at });
  return world;
};

test("readRowTimeline reads the row's timeline from the code host and refuses rather than reporting an empty timeline", () => {
  timelineOf(2649, { event: "labeled", label: "answer:ceo", at: "2026-09-26T12:42:47Z" });
  assert.deepEqual(readRowTimeline(2649, noGh),
    [{ event: "labeled", label: { name: "answer:ceo" }, created_at: "2026-09-26T12:42:47Z" }]);
  const refused = timelineOf(2649, { event: "labeled", label: "answer:ceo", at: "2026-09-26T12:42:47Z" });
  refused.gate.events.set(2649, new Error("HTTP 404"));
  assert.equal(readRowTimeline(2649, noGh), null,
    "a refused read is null, never [] -- [] would read every bare label on it as unexplained");
});

test("a bare `answer:` label wakes the row's own HOLDER, never the addressee named in it", () => {
  timelineOf(2649, { event: "labeled", label: "answer:ceo", at: "2026-09-26T12:42:47Z" });
  const [order] = bareAnswerLabelOrders([holderRow(2649, "worker-2632", "ceo")], noGh) as
    { session: string, cause: string, causeKey: string }[];
  assert.equal(order.session, "worker-2632", "the holder is woken, never `ceo`, who has nothing to answer");
  assert.equal(order.cause, "answer-label-unexplained");
  assert.match(order.causeKey, /^worker-2632\/answer-label-unexplained\/row-2649\/ceo\//);
});

test("a comment posted at or after the label answers it, and nothing fires", () => {
  timelineOf(2649, { event: "labeled", label: "answer:ceo", at: "2026-09-26T12:42:47Z" }, { event: "commented", at: "2026-09-26T12:42:47Z" });
  assert.deepEqual(bareAnswerLabelOrders([holderRow(2649, "worker-2632", "ceo")], noGh), []);
});

test("a row nobody currently holds has nobody this cause can wake", () => {
  timelineOf(2649, { event: "labeled", label: "answer:ceo", at: "2026-09-26T12:42:47Z" });
  assert.deepEqual(
    bareAnswerLabelOrders([{ number: 2649, labels: [{ name: "answer:ceo" }] }], noGh), []);
});

test("answer-label-unexplained is FINISH and an ACTION cause, `claim-stalled`'s own classification", () => {
  assert.ok(CAUSES.includes("answer-label-unexplained"));
  assert.ok(!START_CAUSES.includes("answer-label-unexplained"),
    "its subject is a row the holder already holds, which a drain exists to land");
  assert.ok(!JUDGMENT_CAUSES.includes("answer-label-unexplained"),
    "the two remedies -- post the question, remove the label -- are one command each, not a standing "
    + "judgment to re-ask");
});

test("readOpenRows refuses rather than reporting an empty tracker", () => {
  assert.equal(readOpenRows(() => { throw new Error("HTTP 502"); }), null);
  assert.equal(readOpenRows(() => "not json"), null);
  const rows = [owedRow(914, "ceo"), { number: 2, labels: [{ name: "backlog" }] }];
  assert.equal(readOpenRows(() => JSON.stringify(rows))?.length, 2, "it returns EVERY open row...");
  assert.deepEqual(withAnswerLabel(rows).map((r: { number: number }) => r.number), [914],
    "...and each cause filters it, so one read serves both");
});

test("one row leaving a lane does not reopen judgment on the rows that stayed", () => {
  const row = (n: number) => ({ number: n, labels: [{ name: "backlog" }, { name: "lane:ceo" }] });
  const five = decide({ prs: [], readyRows: [], promotableRows: [row(1), row(2), row(3)] })
    .filter((o: { cause: string }) => o.cause === "lane-backlog-unpromoted");
  const four = decide({ prs: [], readyRows: [], promotableRows: [row(1), row(2)] })
    .filter((o: { cause: string }) => o.cause === "lane-backlog-unpromoted");

  assert.deepEqual(five.map((o: { causeKey: string }) => o.causeKey),
    ["ceo/lane-backlog-unpromoted/row-1", "ceo/lane-backlog-unpromoted/row-2",
      "ceo/lane-backlog-unpromoted/row-3"]);
  assert.deepEqual(four.map((o: { causeKey: string }) => o.causeKey), five.slice(0, 2)
    .map((o: { causeKey: string }) => o.causeKey),
    "#3 leaving changes NOTHING about #1 and #2 -- under the old count key every one of them moved");
});

test("a lane's orders are capped like every other row order", () => {
  const many = Array.from({ length: 40 }, (_, i) => ({ number: i + 1,
    labels: [{ name: "backlog" }, { name: "lane:ceo" }] }));
  const orders = decide({ prs: [], readyRows: [], promotableRows: many })
    .filter((o: { cause: string }) => o.cause === "lane-backlog-unpromoted");
  assert.equal(orders.length, MAX_ROW_ORDERS_PER_TICK);
});

/**
 * `blocked` MUST NAME WHAT IT WAITS ON -- the root cause behind an empty queue, not the pile.
 *
 * THE THREE WHYS, run 2026-09-20 when the chairman asked why nobody was working:
 *   1. the engineer pool had ZERO claimable rows -- 1 of 38 free, and lane-owned
 *   2. the entire remaining supply was ELEVEN rows labelled `blocked`, untouched since 19 Sep
 *   3. nothing re-examines them: `blocked` is filtered out AT READ TIME by `NOT_STARTABLE`, and the
 *      nightly prose check caught 1 of 11 -- TEN WERE INVISIBLE TO EVERY CHECK IN THE SYSTEM
 *
 * The fourth why is where this fix belongs: #1780 added `blockedBy`/`Not-before:` as PREFERRED and left
 * `blocked` legal, unexaminable and unmigrated, so the pile both persisted and regenerated.
 * @param n the row's issue number
 * @param extra fields added to the row, such as its `blockedBy` or `body`
 */
const staleBlocked = (n: number, extra: Record<string, unknown> = {}) => ({ number: n, title: `row ${n}`,
  labels: [{ name: "backlog" }, { name: "blocked" }], ...extra });

test("a `blocked` row naming nothing is reported; one naming something is not", () => {
  const bare = staleBlocked(1731);
  const edge = staleBlocked(72, { blockedBy: { nodes: [{ number: 9, state: "OPEN" }] } });
  const dated = staleBlocked(1234, { body: "Not-before: 2099-01-01" });
  assert.deepEqual(blockedWithoutReferent([bare, edge, dated], "2026-09-20").map((r) => r.number),
    [1731], "a recorded blocker is examinable; a bare label is not");
});

test("it fires on the PROPERTY, so it catches new rows as well as today's pile", () => {
  const [order] = blockedReferentOrders([staleBlocked(1731)], [], "2026-09-20") as
    { session: string, cause: string, causeKey: string, prompt: string }[];
  assert.deepEqual([order.session, order.cause, order.causeKey],
    ["product-manager", "blocked-unexaminable", "product-manager/blocked-unexaminable/row-1731"]);
  assert.match(order.prompt, /--add-blocked-by/);
  assert.match(order.prompt, /Not-before: YYYY-MM-DD/);
  assert.match(order.prompt, /REMOVE the `blocked` label/);
});

test("`blocked` is NOT banned -- a wait neither mechanism can express is real", () => {
  const [order] = blockedReferentOrders([staleBlocked(1520)], [], "2026-09-20") as { prompt: string }[];
  assert.match(order.prompt, /if the wait is real and neither of those two can express it/);
  assert.match(order.prompt, /what\s+would clear it and who would notice/);
});

test("it waits for an empty shelf, like epic-unfiled", () => {
  assert.deepEqual(blockedReferentOrders([staleBlocked(1)], [{ number: 9 }], "2026-09-20"), [],
    "a stale label while claimable work exists is untidy, not urgent");
});

test("a row whose blocker has CLOSED is reported, because the label outlived the condition", () => {
  const cleared = staleBlocked(1731, { blockedBy: { nodes: [{ number: 9, state: "CLOSED" }] } });
  assert.deepEqual(blockedWithoutReferent([cleared], "2026-09-20").map((r) => r.number), [1731]);
});

test("an epic with a recorded blocker is not reported as unfiled", () => {
  const blocked = { number: 57, title: "pnpm", subIssuesSummary: { total: 0 },
    blockedBy: { nodes: [{ number: 9, state: "OPEN" }] } };
  const dated = { number: 69, title: "split", subIssuesSummary: { total: 0 },
    body: "Not-before: 2099-01-01" };
  const plain = { number: 34, title: "captures", subIssuesSummary: { total: 0 } };

  assert.deepEqual(unfiledEpics([blocked, dated, plain], "2026-09-20").map((e) => e.number), [34],
    "only the epic that is genuinely unfiled AND not waiting");
  assert.deepEqual(epicOrders([blocked, dated], []), [],
    "and an epic waiting on a recorded condition produces no order at all");
});

test("a CLEARED blocker makes the epic unfiled again, with no human involved", () => {
  const cleared = { number: 57, subIssuesSummary: { total: 0 },
    blockedBy: { nodes: [{ number: 9, state: "CLOSED" }] } };
  assert.deepEqual(unfiledEpics([cleared], "2026-09-20").map((e) => e.number), [57]);
});

test("readOpenRows fetches the fields an epic cause lives in", () => {
  const calls: string[][] = [];
  readOpenRows((args: string[]) => { calls.push(args); return "[]"; });
  const json = calls[0][calls[0].indexOf("--json") + 1];
  assert.match(json, /body/);
  assert.match(json, /blockedBy/);
  assert.match(json, /subIssuesSummary/);
});

test("`needs:chairman` satisfies the cause, because it names a person a machine can check", () => {
  const bare = { number: 72, title: "npm", labels: [{ name: "backlog" }, { name: "blocked" }] };
  const named = { number: 72, title: "npm",
    labels: [{ name: "backlog" }, { name: "blocked" }, { name: CHAIRMAN_LABEL }] };
  assert.equal(blockedWithoutReferent([bare], "2026-09-20").length, 1);
  assert.deepEqual(blockedWithoutReferent([named], "2026-09-20"), [],
    "a wait on a person is named, routed by `chairman-blocked`, and cleared by removing the label");
});

test("A11-499: the prompt offers no person-shaped answer, and its comment-only one carries a horizon", () => {
  const [order] = blockedReferentOrders([{ number: 72, title: "npm",
    labels: [{ name: "blocked" }] }], [], "2026-09-20") as { prompt: string }[];
  assert.match(order.prompt, /ONE of three things/);
  assert.doesNotMatch(order.prompt, /needs:chairman/);
  assert.match(order.prompt, /AND ADD A `Not-before:` FOR WHEN IT SHOULD NEXT BE\s+RE-CHECKED/,
    "an explained wait must carry a horizon, or it is a loop rather than an answer");
});

/**
 * A DECISION NOBODY CAN SEE IS NOT A DECISION -- the fourth instance of one defect.
 *
 *   `fleet-gated`  not the pool's | IS orchestrator's         -- #1770
 *   `blocked`      not startable  | a claim with no referent  -- #1780
 *   `epic`         not pickable   | nobody has FILED it       -- #1784
 *   `decision`     not startable  | SOMEONE OWES A DECISION   -- this
 *
 * MEASURED 2026-09-21: four `decision` rows open, NOT ONE visible to any cause. #1734 ("the gate can
 * only see GitHub objects") had sat unreachable for days while being cited repeatedly as awaiting a
 * ruling. #1817 was filed BY THIS SESSION for `ceo`, carrying `decision` + `lane:ceo` -- a label pair
 * that guaranteed `ceo` would never be told about it.
 * @param n the row's issue number
 * @param extra further label names the row carries
 */
const decisionRow = (n: number, ...extra: string[]) => ({ number: n, title: `row ${n}`,
  labels: [{ name: "backlog" }, { name: "decision" }, ...extra.map((name) => ({ name }))] });

test("a laned decision reaches its lane owner; an unlaned one reaches product-manager", () => {
  assert.equal(ownerOf(decisionRow(1817, "lane:ceo")), "ceo");
  assert.equal(ownerOf(decisionRow(1734)), "product-manager",
    "an UNOWNED decision is a filing gap, and lane labels are product-manager's brief");
  assert.equal(ownerOf({ number: 1, labels: [{ name: "backlog" }] }), null,
    "and an ordinary backlog row is still the pool's");
});

test("every decision row produces an order for its owner", () => {
  const orders = decide({ prs: [], readyRows: [],
    promotableRows: [decisionRow(1817, "lane:ceo"), decisionRow(1734)] }) as
    { session: string, causeKey: string }[];
  assert.deepEqual(orders.map((o) => o.session).sort(), ["ceo", "product-manager"]);
  assert.ok(orders.some((o) => o.causeKey.endsWith("row-1734")));
});

test("the owner set is DERIVED from the rows, so a new ownerOf case cannot go unrouted", () => {
  const orders = decide({ prs: [], readyRows: [], promotableRows: [decisionRow(9)] }) as
    { session: string }[];
  assert.deepEqual(orders.map((o) => o.session), ["product-manager"]);
});

test("the empty-shelf prompt asks whether a row is STILL TRUE, and to record what it found", () => {
  const shelf = decide({ prs: [], readyRows: [],
    promotableRows: [{ number: 1731, labels: [{ name: "backlog" }] }] })
    .find((o: { cause: string }) => o.cause === "ready-queue-empty") as { prompt: string };
  assert.match(shelf.prompt, /IS IT STILL TRUE\?/);
  assert.match(shelf.prompt, /RECORD WHAT YOU FOUND, ON THE ROWS YOU EXAMINED/);
  assert.match(shelf.prompt, /Promoting nothing and saying why\s+is a valid answer/,
    "the guarantee that doing nothing is legitimate must survive both additions");
});

test("the comment-only option requires a `Not-before:` horizon", () => {
  const [order] = blockedReferentOrders([{ number: 1520, title: "rehearsal count",
    labels: [{ name: "blocked" }] }], [], "2026-09-21") as { prompt: string }[];
  for (const pattern of [/AND ADD A `Not-before:` FOR WHEN IT SHOULD NEXT BE\s+RE-CHECKED/, /NOT OPTIONAL/]) {
    assert.match(order.prompt, pattern);
  }
  assert.doesNotMatch(order.prompt, /DOES NOT STOP THIS BEING ASKED AGAIN/,
    "the old instruction told the org the loop was deliberate -- it must not survive");
});

test("an explained wait WITH a horizon goes quiet, and comes back once", () => {
  const explained = { number: 1520, labels: [{ name: "blocked" }],
    body: "Not-before: 2026-09-28\n\nwaits on the run count reaching 20" };
  assert.deepEqual(blockedWithoutReferent([explained], "2026-09-21"), [],
    "quiet while the horizon stands");
  assert.equal(blockedWithoutReferent([explained], "2026-09-28").length, 1,
    "and asked ONCE more when it passes -- an unexaminable wait is the kind that quietly becomes true");
});

/**
 * A SESSION GETS ONE ORDER PER TICK, SO EVERY ORDER MUST NAME THE REST OF ITS QUEUE.
 *
 * `wake.ts`'s `deliver` marks a session `working` the moment it is prompted, so a second order in the
 * same tick is refused -- correct, since two prompts cannot be typed into one live terminal. Before
 * 2026-09-20 that cost nothing: this cause emitted ONE order per owner naming up to eight rows, and a
 * session got its whole queue in one prompt.
 *
 * #1799's fix re-keyed per row so a standing judgment stopped being re-litigated when an unrelated row
 * moved. That was right. THE IMPLEMENTATION SERIALISED THE QUEUE: one order per row, one delivered per
 * tick, the rest deduped for two hours each.
 *
 * MEASURED 2026-09-21: `orchestrator` spent the day reasoning correctly about #1768 -- a row that cannot
 * move for TWELVE HOURS -- while #1663, #1042, #914 and #1830 sat with nothing stopping them and ten
 * workers idle. Every answer it gave was sound. It was never told the others existed in the same breath.
 * @param n the row's issue number
 */
const owned = (n: number) => ({ number: n, title: `row ${n}`,
  labels: [{ name: "backlog" }, { name: "lane:ceo" }] });

test("every order names the owner's OTHER actionable rows", () => {
  const [first] = decide({ prs: [], readyRows: [],
    promotableRows: [owned(1768), owned(1663), owned(914)] }) as { prompt: string }[];
  assert.match(first.prompt, /YOU ALSO OWN 2 OTHER ACTIONABLE ROW\(S\): #1663, #914/);
  assert.match(first.prompt, /DO NOT END YOUR TURN THERE/);
  assert.match(first.prompt, /ONE ORDER PER TICK/,
    "a session must know the others are not arriving in a minute, or waiting looks reasonable");
});

test("the row itself is never listed among its own others", () => {
  const orders = decide({ prs: [], readyRows: [],
    promotableRows: [owned(1), owned(2)] }) as { prompt: string }[];
  assert.doesNotMatch(orders[0].prompt, /ROW\(S\): #1\b/, "#1's order must not tell it to also do #1");
  assert.match(orders[0].prompt, /ROW\(S\): #2/);
  assert.match(orders[1].prompt, /ROW\(S\): #1/);
});

test("a lone row says nothing about others, rather than an empty list", () => {
  const [only] = decide({ prs: [], readyRows: [], promotableRows: [owned(914)] }) as { prompt: string }[];
  assert.doesNotMatch(only.prompt, /YOU ALSO OWN/,
    "an owner with one row must not be told to go and do the rest of nothing");
});

test("the causeKey is STILL per row -- both properties, neither traded", () => {
  const orders = decide({ prs: [], readyRows: [],
    promotableRows: [owned(1768), owned(1663)] }) as { causeKey: string }[];
  assert.deepEqual(orders.map((o) => o.causeKey),
    ["ceo/lane-backlog-unpromoted/row-1768", "ceo/lane-backlog-unpromoted/row-1663"]);
});

const doneEpic = (n: number, total = 1) => ({ number: n, title: `epic ${n}`,
  labels: [{ name: "backlog" }, { name: "epic" }], subIssuesSummary: { total, completed: total } });

test("#1848: every child closed is FINISHED; part-done and never-filed are not", () => {
  assert.deepEqual(finishedEpics([doneEpic(1317, 10), epic(149, 6), epic(69)]).map((e) => e.number), [1317],
    "#1317 is 10/10 -- done. #149 is 6 children with none closed. #69 has none at all, which is "
    + "unfiledEpics' finding, not this one");
  assert.deepEqual(finishedEpics([]), []);
  assert.deepEqual(finishedEpics(undefined as never), []);
});

test("#1848: THE TWO CAUSES ARE DISJOINT -- no epic is ever both unfiled and finished", () => {
  const population = [epic(69), epic(149, 6), doneEpic(1317, 10), doneEpic(31)];
  const unfiled = unfiledEpics(population).map((e) => e.number);
  const finished = finishedEpics(population).map((e) => e.number);
  assert.deepEqual(unfiled, [69]);
  assert.deepEqual(finished, [1317, 31]);
  assert.deepEqual(unfiled.filter((n) => finished.includes(n)), [],
    "an epic with zero children must never also count as finished");
});

test("#1848: a WAITING epic is waiting, not finished -- #1780's filter, same as unfiledEpics", () => {
  const held = { ...doneEpic(57, 3), body: "Not-before: 2099-01-01\n" };
  assert.deepEqual(finishedEpics([held]), [],
    "a recorded waiting condition means the answer is already known; asking again is how #57 got "
    + "re-litigated after correctly declining");
  assert.deepEqual(finishedEpics([{ ...doneEpic(58, 3), blockedBy: { nodes: [{ number: 5, state: "OPEN" }] } }]), [],
    "a real blockedBy edge counts too, not only the date field -- and the shape is GraphQL's "
    + "`{ nodes: [...] }`, which my first fixture got wrong and the test caught");
  assert.deepEqual(finishedEpics([{ ...doneEpic(59, 3), blockedBy: { nodes: [{ number: 5, state: "CLOSED" }] } }])
    .map((e) => e.number), [59],
    "POSITIVE CONTROL: a CLOSED blocker is not a wait, or a finished epic would be hidden for ever "
    + "by an edge that resolved months ago");
});

test("#1848: it goes to product-manager, keyed per epic", () => {
  const [order] = finishedEpicOrders([doneEpic(1317, 10)]) as
    { session: string, cause: string, discriminator: string, causeKey: string }[];
  assert.equal(order.cause, "epic-finished");
  assert.equal(order.session, "product-manager", "filing is product-manager's lane");
  assert.equal(order.discriminator, "1317");
  assert.equal(order.causeKey, "product-manager/epic-finished/epic-1317",
    "#1799: keyed on the epic, so closing an unrelated one does not re-litigate this judgment");
});

const REAL_SUMMARY_MOVES_EPIC = { completed: 13, percentCompleted: 100, total: 13 };
const REAL_SUMMARY_BARE_EPIC = { completed: 23, percentCompleted: 100, total: 23 };
const DONE_WHEN_2899 = "## What it is\n\nx\n\n## Done-when\n\n1. The gate raises it.\n2. **A live reading** after it merges.\n\n## Fleet\n\nNo.\n";
const finishedMovesEpic = { number: 2899, title: "atomaut moves", labels: [{ name: "epic" }, { name: "out-of-release" }],
  subIssuesSummary: REAL_SUMMARY_MOVES_EPIC, body: DONE_WHEN_2899 };
const finishedBareEpic = { number: 69, title: "epic 69", labels: [{ name: "epic" }], subIssuesSummary: REAL_SUMMARY_BARE_EPIC, body: "no sections here\n" };

test("#4042: a 13-of-13 epic is ordered with a Ready row on the shelf -- the inverse of #1848's pin", () => {
  const rows = [{ number: 9, title: "claimable", labels: [{ name: "ready" }] }, finishedMovesEpic];
  const orders = decide({ prs: [], readyRows: [{ number: 9, title: "claimable" }], epics: epicRowsOf(rows),
    promotableRows: [], chairmanBlocked: [] }).filter((o: { cause: string }) => o.cause === "epic-finished") as
    { session: string, subject: string, prompt: string }[];
  assert.equal(orders.length, 1, "exactly one order, with the shelf non-empty");
  assert.equal(orders[0].session, "product-manager");
  assert.equal(orders[0].subject, "epic-2899");
  assert.match(orders[0].prompt, /13 of 13/);
});

test("#4042: the order quotes the epic's own Done-when lines, and says so when there are none", () => {
  const [order] = finishedEpicOrders([finishedMovesEpic]) as { prompt: string }[];
  assert.match(order.prompt, /> 1\. The gate raises it\./);
  assert.match(order.prompt, /> 2\. \*\*A live reading\*\* after it merges\./);
  assert.doesNotMatch(order.prompt, /Fleet|What it is/, "the quote stops at the next heading and starts at Done-when");
  const [bare] = finishedEpicOrders([finishedBareEpic]) as { prompt: string }[];
  assert.match(bare.prompt, /NO `## Done-when` SECTION/, "an epic with nothing to check against says so, rather than quoting nothing");
  assert.match(bare.prompt, /23 of 23/);
});

test("#4042 POSITIVE CONTROLS: 18 of 19, 0 of 0 and a waiting epic yield none, so the firing is selective and not 'every epic'", () => {
  const part = { ...finishedMovesEpic, number: 1, subIssuesSummary: { completed: 18, percentCompleted: 94, total: 19 } };
  const none = { ...finishedMovesEpic, number: 2, subIssuesSummary: { completed: 0, percentCompleted: 0, total: 0 } };
  const waiting = { ...finishedMovesEpic, number: 3, body: "Not-before: 2099-01-01\n" };
  assert.deepEqual(finishedEpicOrders([part]), [], "18 of 19 has a child open");
  assert.deepEqual(finishedEpicOrders([none]), [], "0 of 0 is `epic-no-children`'s, which `unfiledEpics` already asks");
  assert.deepEqual(finishedEpicOrders([waiting]), [], "a waiting epic is waiting (finishedEpics' filter stands)");
  assert.deepEqual(finishedEpicOrders([part, none, waiting, finishedMovesEpic, finishedBareEpic]).map((o: { subject: string }) => o.subject),
    ["epic-2899", "epic-69"], "and in one population only the two finished epics are ordered");
});

test("#4042: doneWhenLines reads the section and nothing around it", () => {
  assert.deepEqual(doneWhenLines(DONE_WHEN_2899), ["1. The gate raises it.", "2. **A live reading** after it merges."]);
  assert.deepEqual(doneWhenLines("### Done when\n- a\n"), ["- a"], "any heading depth, and 'Done when' with a space");
  assert.deepEqual(doneWhenLines("## Region\nx\n"), []);
  assert.deepEqual(doneWhenLines(undefined), []);
  assert.equal(doneWhenLines(`## Done-when\n${"x\n".repeat(40)}`).length, 12, "capped, so one long epic cannot flood the order");
  assert.ok(doneWhenLines(`## Done-when\n${"y".repeat(900)}\n`)[0].length < 410);
});

test("#1848: THE ORDER ASKS, IT DOES NOT ASSERT -- 'file the next tranche' must survive as an answer", () => {
  const [order] = finishedEpicOrders([doneEpic(34, 2)]) as { prompt: string }[];
  for (const [pattern, why] of [
    [/never been filed/, "the unfiled-supply reading must be offered explicitly"],
    [/--parent 34/, "and the epic->child link stays DATA, not prose"],
    [/2 of 2/, "the counts it judged on are in the prompt, not left to be re-read"],
    [/RECORD THE ANSWER ON THE EPIC/, "or the next reader re-derives a judgment already made -- #1799's whole finding"],
  ] as const) assert.match(order.prompt, pattern, why);
});

test("#1848 POSITIVE CONTROL: a backlog with nothing finished says nothing at all", () => {
  assert.deepEqual(finishedEpicOrders([epic(69), epic(149, 6)]), [],
    "this cause must be capable of finding nothing, or product-manager learns to ignore it");
  assert.deepEqual(finishedEpicOrders([]), []);
});

test("#1848: one order per finished epic, capped like every other row cause", () => {
  const many = Array.from({ length: MAX_ROW_ORDERS_PER_TICK + 3 }, (_, i) => doneEpic(i + 1));
  assert.equal(finishedEpicOrders(many).length, MAX_ROW_ORDERS_PER_TICK,
    "nine finished epics in one tick must not become nine orders");
});

/** The two milestones the batch reads the same way: the version-one path, and the one an off-path row lands on. Literals, since the feeders no longer carry either as a constant. */
const ON_PATH = "Road to version one";
const OFF_PATH = "Out of release";

const batchRow = (rowNumber: number, milestone: string | null = ON_PATH) => ({
  number: rowNumber,
  labels: [{ name: "fleet-gated" }],
  milestone: milestone === null ? null : { title: milestone },
});

test("#1941/#2443: the batch is every open fleet-gated row, in row order, WHATEVER ITS MILESTONE", () => {
  const rows = [batchRow(1768), batchRow(1042), batchRow(99, OFF_PATH),
    { number: 5, labels: [{ name: "backlog" }], milestone: { title: ON_PATH } }];
  assert.deepEqual(fleetBatchRows(rows).map((r) => r.number), [99, 1042, 1768],
    "label-scoped, and SORTED -- an unsorted set would mint a different causeKey "
    + "for the same batch depending on what order GitHub happened to return it in");
  assert.deepEqual(fleetBatchRows([batchRow(1, null)]).map((r) => r.number), [1],
    "a row with no milestone at all is still a row that needs a fleet run");
});

test("#2443: a fleet-gated row carrying `out-of-release` and the `Out of release` milestone IS offered", () => {
  const offPath = { ...batchRow(2212, OFF_PATH),
    labels: [{ name: "fleet-gated" }, { name: "out-of-release" }] };
  const [order] = fleetBatchOrders([offPath]);
  assert.equal(order?.causeKey, "orchestrator/fleet-batch-due/2212");
  assert.doesNotMatch(order.prompt, /Road to version one/, "the order no longer claims a milestone");
  assert.deepEqual(fleetBatchOrders([batchRow(2258)]).map((o) => o.causeKey),
    ["orchestrator/fleet-batch-due/2258"], "POSITIVE CONTROL: the on-path case is unchanged");
});

test("#2443: the selector is ONE object, and its two halves name the same label", () => {
  assert.deepEqual([...FLEET_GATED_SELECTOR.listArgs], ["--label", FLEET_GATED_SELECTOR.label]);
  assert.ok(FLEET_GATED_SELECTOR.matches(batchRow(1)), "the local half accepts a fleet-gated row");
  assert.ok(!FLEET_GATED_SELECTOR.matches({ number: 2, labels: [{ name: "backlog" }] }),
    "and refuses a row without the label");
});

test("#1941: THE CAUSEKEY IS THE SET, so it fires when the set changes and never on a clock", () => {
  const [before] = fleetBatchOrders([batchRow(1042), batchRow(1768)]);
  const [same] = fleetBatchOrders([batchRow(1768), batchRow(1042)]);
  assert.equal(before.causeKey, same.causeKey,
    "the same batch in a different order is the same question -- or every tick would re-ask it");
  const [changed] = fleetBatchOrders([batchRow(1042)]);
  assert.notEqual(before.causeKey, changed.causeKey,
    "a row leaving the set IS a change, and must reach orchestrator rather than wait for tonight");
  assert.equal(before.causeKey, "orchestrator/fleet-batch-due/1042.1768");
});

test("#1941: a COUNT would not do, which is the whole of #1799's finding", () => {
  const [firstBatch] = fleetBatchOrders([batchRow(1), batchRow(2)]);
  const [secondBatch] = fleetBatchOrders([batchRow(3), batchRow(4)]);
  assert.notEqual(firstBatch.causeKey, secondBatch.causeKey, "same size, different rows, different question");
});

test("#1941: an empty gated set says nothing at all -- the positive control", () => {
  assert.deepEqual(fleetBatchOrders([]), []);
  assert.deepEqual(fleetBatchOrders([{ number: 5, labels: [{ name: "backlog" }] }]), [],
    "this cause must be capable of finding nothing, or orchestrator learns to ignore it");
});

test("#1941: the order tells orchestrator how to LEAVE the set, not just to work it", () => {
  const [order] = fleetBatchOrders([batchRow(1768)]);
  assert.deepEqual([order.session, order.cause], ["orchestrator", "fleet-batch-due"]);
  for (const pattern of [/Fleet-hold-until:/, /--add-blocked-by/, /Not-before:/]) assert.match(order.prompt, pattern);
  assert.match(order.prompt, /NOT ON A CLOCK/,
    "the prompt says why it arrived now, so the reader does not defer it to tonight out of habit");
});


const TODAY = "2026-09-23";
const NOW = Date.parse("2026-09-23T12:00:00Z");
const CLOCK = { today: TODAY, nowMs: NOW };

/**
 * A `fleet-gated` row on the milestone, with whatever waiting condition the case is about.
 * The batch honours each condition, so writing one takes the row out of it.
 * @param rowNumber the row's issue number
 * @param extra fields added to the row, such as its `body` or `blockedBy`
 */
const gatedRow = (rowNumber: number, extra: Record<string, unknown> = {}) => ({
  number: rowNumber,
  labels: [{ name: "fleet-gated" }],
  milestone: { title: ON_PATH },
  ...extra,
});

/**
 * An open edge on a claimed row can only have arrived after the claim, because the claim refuses a row whose edge is still open.
 */
const blockedByOpen = { blockedBy: { nodes: [{ number: 1918, state: "OPEN" }] } };
const blockedByClosed = { blockedBy: { nodes: [{ number: 1918, state: "CLOSED" }] } };

test("#2443: the waiting fields still shelve an OFF-path row, exactly as they do an on-path one", () => {
  const future = { ...gatedRow(2212, { body: "Not-before: 2026-09-30" }), milestone: { title: OFF_PATH } };
  const blocked = { ...gatedRow(2213, blockedByOpen), milestone: { title: OFF_PATH } };
  const free = { ...gatedRow(2214), milestone: { title: OFF_PATH } };
  const { batch, waiting } = partitionFleetBatch([future, blocked, free], CLOCK);
  assert.deepEqual(batch.map((r) => r.number), [2214], "the runnable off-path row is offered");
  assert.deepEqual(waiting.map((w) => w.number), [2212, 2213], "the waiting ones leave, and are reported");
});

test("#2027: an open `blockedBy` edge takes the row out of the fleet batch -- and a closed one puts it back", () => {
  assert.deepEqual(fleetBatchRows([gatedRow(1976, blockedByOpen)], CLOCK), [],
    "#1976 was dispatched and shelved by the same tick; the shelving was the true reading");
  assert.deepEqual(
    fleetBatchRows([gatedRow(1976, blockedByClosed)], CLOCK).map((r) => r.number),
    [1976], "a blocker that has CLOSED is a condition that cleared, and the row comes back by itself");
});

test("#2027: a future `Not-before:` takes the row out -- and today's date puts it back", () => {
  const future = gatedRow(1042, { body: "Not-before: 2026-09-30" });
  assert.deepEqual(fleetBatchRows([future], CLOCK), [],
    "#1042 carried exactly this on 2026-09-22 and was dispatched anyway");
  const arrived = gatedRow(1042, { body: `Not-before: ${TODAY}` });
  assert.deepEqual(fleetBatchRows([arrived], CLOCK).map((r) => r.number), [1042],
    "POSITIVE CONTROL: `Not-before:` is not-BEFORE, so the named day itself is runnable");
});

test("#2027: a live `Fleet-hold-until:` takes the row out -- and a lapsed one puts it back", () => {
  const live = gatedRow(1768, { body: "Fleet-hold-until: 2026-09-23T18:00:00Z" });
  assert.deepEqual(fleetBatchRows([live], CLOCK), [],
    "a multi-round same-build sequence owns the fleet until the second it named");
  const lapsed = gatedRow(1768, { body: "Fleet-hold-until: 2026-09-23T06:00:00Z" });
  assert.deepEqual(fleetBatchRows([lapsed], CLOCK).map((r) => r.number), [1768],
    "POSITIVE CONTROL: the hold lapses with no edit to anyone's row, which is the property it was built for");
});

test("#2027: an `answer:<session>` label takes the row out -- and removing it puts the row back", () => {
  const owed = { number: 914, milestone: { title: ON_PATH },
    labels: [{ name: "fleet-gated" }, { name: `${ANSWER_PREFIX}product-manager` }] };
  assert.deepEqual(fleetBatchRows([owed], CLOCK), [],
    "#914 is the row that cost 6.5 hours waiting for a ruling -- re-dispatching it is re-asking it");
  assert.deepEqual(fleetBatchRows([gatedRow(914)], CLOCK).map((r) => r.number), [914],
    "POSITIVE CONTROL: removing the label IS the act of answering, and the row returns on that alone");
});

test("#2027: a whole batch that is waiting produces NO ORDER, rather than an order naming it", () => {
  const allWaiting = [gatedRow(31, blockedByOpen), gatedRow(1042, { body: "Not-before: 2026-09-30" }),
    gatedRow(1768, { body: "Fleet-hold-until: 2026-09-23T18:00:00Z" })];
  assert.deepEqual(fleetBatchOrders(allWaiting, CLOCK), [],
    "every answer is already recorded in a field; re-reporting them is the treadmill the order's own "
    + "last sentence was written to prevent");
  const [order] = fleetBatchOrders([...allWaiting, gatedRow(1908)], CLOCK);
  assert.equal(order?.causeKey, "orchestrator/fleet-batch-due/1908",
    "POSITIVE CONTROL: the one genuinely runnable row still reaches orchestrator, and alone -- the "
    + "2026-09-22 batch of nine was eight answered rows and this one");
});

test("#2027: a shelved fleet row is REPORTED, never silently dropped", () => {
  const { batch, waiting } = partitionFleetBatch(
    [gatedRow(1976, blockedByOpen), gatedRow(1908)], CLOCK);
  assert.deepEqual(batch.map((r) => r.number), [1908]);
  assert.deepEqual(waiting, [{ number: 1976,
    reason: "blocked by #1918 -- declared on the row, and it clears itself" }],
    "the same sentence the engineer pool's shelvings print, because a row that vanishes silently is the "
    + "failure `blocked` already is");
});

test("#2730: `needs:chairman` takes a row out of the fleet batch -- and removing it puts the row back", () => {
  const asked = gatedRow(2728, { labels: [{ name: "fleet-gated" }, { name: CHAIRMAN_LABEL }] });
  assert.deepEqual(fleetBatchRows([asked], CLOCK), [],
    "#2728 is a credential row answered `needs:chairman`; re-dispatching it is re-asking it");
  assert.deepEqual(fleetBatchRows([gatedRow(2728)], CLOCK).map((r) => r.number), [2728],
    "POSITIVE CONTROL: removing the label IS the act of answering, and the row returns on that alone");
});

test("#2730: a `needs:chairman` row is REPORTED as waiting, in the sentence the other conditions get", () => {
  const asked = gatedRow(2728, { labels: [{ name: "fleet-gated" }, { name: CHAIRMAN_LABEL }] });
  const { batch, waiting } = partitionFleetBatch([asked, gatedRow(1908)], CLOCK);
  assert.deepEqual(batch.map((r) => r.number), [1908]);
  assert.deepEqual(waiting, [{ number: 2728,
    reason: "waiting on the chairman (needs:chairman) -- declared on the row, and it clears itself" }]);
});

test("#2730: a whole batch answered `needs:chairman` produces NO ORDER, rather than re-firing on it", () => {
  const asked = gatedRow(2728, { labels: [{ name: "fleet-gated" }, { name: CHAIRMAN_LABEL }] });
  assert.deepEqual(fleetBatchOrders([asked], CLOCK), [],
    "the answer is already recorded in the label; re-reporting it is the treadmill #2027 exists to prevent");
});

const heldRow = (rowNumber: number, session: string, extra: Record<string, unknown> = {}) => ({
  number: rowNumber,
  labels: [{ name: "in-progress" }, { name: `session:${session}` }],
  ...extra,
});

test("#2027: one still-open blocker is not a clearing -- the positive control on the negative", () => {
  assert.deepEqual(blockerClearedOrders([heldRow(1908, "worker-capture",
    { blockedBy: { nodes: [{ number: 1948, state: "CLOSED" }, { number: 1918, state: "OPEN" }] } })], TODAY), [],
    "the LAST condition to clear is the one that frees a row");
});

test("#2027: a row that never declared a blocker is not freshly unblocked", () => {
  assert.deepEqual(blockerClearedOrders([heldRow(1908, "worker-capture")], TODAY), []);
  assert.deepEqual(blockerClearedOrders([heldRow(1908, "worker-capture",
    { blockedBy: { nodes: [] } })], TODAY), [], "an empty node list is the same statement");
});

test("#2027: an UNCLAIMED row's cleared blocker is not this cause -- `ready-row-unclaimed` owns that", () => {
  const unclaimed = { number: 1908, labels: [{ name: "ready" }], ...blockedByClosed };
  assert.deepEqual(blockerClearedOrders([unclaimed], TODAY), [],
    "this cause exists for the gap where a row is HELD; offering a free row is another cause's job");
  const noSession = { number: 1908, labels: [{ name: "in-progress" }], ...blockedByClosed };
  assert.deepEqual(blockerClearedOrders([noSession], TODAY), [],
    "a claim with no `session:` label names nobody to wake, and waking a session called \"\" is an order "
    + "with nowhere to go");
  const stranded = { number: 1908, ...blockedByClosed,
    labels: [{ name: "was-ready" }, { name: "session:worker-capture" }] };
  assert.deepEqual(blockerClearedOrders([stranded], TODAY), [],
    "the claim label is what says a session is HOLDING the row, and it is the claim this cause resumes");
});

test("#2027: a row still waiting on a DATE or an ANSWER is not announced as runnable", () => {
  assert.deepEqual(blockerClearedOrders([heldRow(1908, "worker-capture",
    { ...blockedByClosed, body: "Not-before: 2026-09-30" })], TODAY), [],
    "its `blockedBy` cleared and its `Not-before:` did not");
  const owing = { number: 1908, ...blockedByClosed,
    labels: [{ name: "in-progress" }, { name: "session:worker-capture" },
      { name: `${ANSWER_PREFIX}ceo` }] };
  assert.deepEqual(blockerClearedOrders([owing], TODAY), [],
    "#2005's rule: a row waiting on a ruling must not be made to look free");
});

test("#2186: a row the FLEET holds is not announced as runnable until the hold passes", () => {
  const held = heldRow(2114, "worker-judge", { ...blockedByClosed, body: "Fleet-hold-until: 2026-09-23T22:00:00Z" });
  assert.deepEqual(blockerClearedOrders([held], TODAY, NOW), [],
    "a live fleet hold is as disqualifying to a holder as an open `blockedBy` edge");
  const [order] = blockerClearedOrders([held], TODAY, Date.parse("2026-09-23T22:00:01Z"));
  assert.equal(order?.session, "worker-judge",
    "and the SAME row is woken once the timestamp has passed -- the other direction, or this is a mute button");
  assert.equal(order?.cause, "blocker-cleared");
});

/** An open pull request as `readPrs` returns it: only `number` and `body` matter to this screen. */
const openPr = (number: number, body: string) => ({ number, body, isDraft: true, files: [], changedFiles: 0 });

test("#2161: the SAME row is announced with no pull request and screened once one names it -- both ways", () => {
  const row = heldRow(2031, "worker-capture", { blockedBy: { nodes: [{ number: 2014, state: "CLOSED" }] } });
  const [unresumed] = blockerClearedOrders([row], TODAY, NOW, { openPrs: [openPr(2999, "Closes #1111")] });
  assert.equal(unresumed?.session, "worker-capture",
    "POSITIVE CONTROL: an open PR for ANOTHER row is not this holder's answer, so the order still goes");
  assert.equal(unresumed?.causeKey, "worker-capture/blocker-cleared/row-2031/2014");
  assert.deepEqual(blockerClearedOrders([row], TODAY, NOW, { openPrs: [] }).map((o) => o.causeKey),
    ["worker-capture/blocker-cleared/row-2031/2014"], "no open PR at all: the holder has not resumed");
  assert.deepEqual(blockerClearedOrders([row], TODAY, NOW, { openPrs: [openPr(2156, "Closes #2031")] }), [],
    "an open PR whose `Closes:` names the row proves the clearing was acted on -- and this is the SAME "
    + "row, session and blocker as the two assertions above");
});

/**
 * An open pull request that carries labels. A held one declares its holder is waiting, so it is not evidence the holder acted on a clearing.
 * @param number the pull request's number
 * @param body the pull request's body, with its `Closes:` lines
 * @param labels the names of the pull request's labels
 */
const heldPrOf = (number: number, body: string, labels: string[]) =>
  ({ ...openPr(number, body), labels: labels.map((name) => ({ name })) });

test("#2493: the holder of a row whose LAST blocker closed is woken although a HELD pull request names the row", () => {
  const waiting = heldRow(2359, "worker-9", { blockedBy: { nodes: [{ number: 2399, state: "OPEN" }] } });
  assert.deepEqual(blockerClearedOrders([waiting], TODAY, NOW,
    { openPrs: [heldPrOf(2376, "Closes #2359", ["hold:worker-9"])] }), [],
    "while the edge is OPEN nobody is woken -- the positive control's other side");
  const cleared = heldRow(2359, "worker-9", { blockedBy: { nodes: [{ number: 2399, state: "CLOSED" }] } });
  const [order] = blockerClearedOrders([cleared], TODAY, NOW,
    { openPrs: [heldPrOf(2376, "Closes #2359", ["hold:worker-9"])] });
  assert.equal(order?.session, "worker-9", "the edge is what wakes the owner: no other message is needed");
  assert.equal(order?.causeKey, "worker-9/blocker-cleared/row-2359/2399");
  assert.deepEqual(blockerClearedOrders([cleared], TODAY, NOW,
    { openPrs: [heldPrOf(2376, "Closes #2359", ["session:worker-9"])] }), [],
    "and an UNHELD open PR still screens, exactly as #2161 says: only the hold changes the reading");
});

test("#2161: it is the DECLARATION that screens, in every spelling the merge gate reads", () => {
  const row = heldRow(2170, "worker-judge", { ...blockedByClosed });
  for (const body of ["Closes #2170", "Closes: #2170", "Closes #2100, #2170", "Closes #2100\nCloses #2170"]) {
    assert.deepEqual(blockerClearedOrders([row], TODAY, NOW, { openPrs: [openPr(2246, body)] }), [], `\`${body}\``);
  }
  for (const body of ["Closes: none -- docs only", "see #2170 for context", "", null]) {
    assert.equal(blockerClearedOrders([row], TODAY, NOW, { openPrs: [openPr(2246, body as string)] }).length, 1,
      `${JSON.stringify(body)} names no row`);
  }
});

test("#2161: a truncated file list does not withdraw the screen -- it reads `prs`, not `comparablePrFiles`", () => {
  const big = { number: 2246, body: "Closes #2170", files: [{ path: "a" }], changedFiles: 400 };
  assert.deepEqual(blockerClearedOrders([heldRow(2170, "worker-judge", { ...blockedByClosed })],
    TODAY, NOW, { openPrs: [big] }), []);
});

test("#2161: the narrowing REMOVES nothing but the resumed row -- one orders, one does not, side by side", () => {
  const rows = [heldRow(2031, "worker-capture", { ...blockedByClosed }),
    heldRow(2145, "worker-5", { ...blockedByClosed })];
  assert.deepEqual(blockerClearedOrders(rows, TODAY, NOW, { openPrs: [openPr(2156, "Closes #2031")] }).map((o) => o.session),
    ["worker-5"], "the holder who has NOT resumed is still told, with #2027's prompt");
  assert.match(blockerClearedOrders(rows, TODAY, NOW, { openPrs: [openPr(2156, "Closes #2031")] })[0]?.prompt ?? "",
    /PICK IT BACK UP/);
});

test("#2161: decide() hands the cause the pull requests it already read", () => {
  const row = heldRow(2031, "worker-capture", { ...blockedByClosed });
  const cleared = (prs: ReturnType<typeof openPr>[]) => decide({ prs, readyRows: [], openRows: [row] })
    .filter((o) => o.cause === "blocker-cleared");
  assert.equal(cleared([]).length, 1, "POSITIVE CONTROL: with no open PR the order is still emitted");
  assert.equal(cleared([openPr(2156, "Closes #2031")]).length, 0,
    "and with the holder's open PR in `prs` the same call emits none -- decide must pass `prs` through");
});

test("#2161: the narrowing spends no `gh` call -- it reads what `draftOrder` already has", () => {
  assert.equal(GH_READS.unconditional.length, 14, "#2161 adds no unconditional read (8 since #2202, 9 since #2075, 10 since #2641, 11 since #2936, 12 since #4001, 13 since #4126, 14 since #4405)");
  const gate = workGateSource();
  const body = gate.slice(gate.indexOf("function rowsWithOpenPr"), gate.indexOf("export function blockerClearedOrders"));
  assert.ok(body.length > 0 && !/\brun\(|spawnSync|defaultRun/.test(body),
    "the helper is pure: no seam, no subprocess, so no binary for a budget to be charged against");
});

test("#2027: blocker-cleared is a FINISH cause, because a claimed row is work in flight", () => {
  assert.ok(CAUSES.includes("blocker-cleared"), "it must be in CAUSES or worker-profile refuses it at run time");
  assert.ok(!START_CAUSES.includes("blocker-cleared"),
    "a drain finishes work in flight and starts none; withholding this strands exactly the claimed rows a "
    + "transfer window needs landed");
});

test("#2741: blocker-cleared is JUDGMENT, the same reclassification row-branch-unshipped got for the same reason", () => {
  assert.ok(JUDGMENT_CAUSES.includes("blocker-cleared"),
    "a clearing a holder has already answered does not become false again twenty minutes later -- an "
    + "ACTION cause's WAKE_TTL_MS re-ask hit MAX_DELIVERIES inside its own first PROMOTION_ASK_WINDOW_MS "
    + "and escalated #1756 twice in one day before the row's own backoff window ever went quiet");
});

test("#2027: decide() routes it, and ahead of the causes that offer new work", () => {
  const orders = decide({ prs: [], readyRows: [],
    openRows: [heldRow(1908, "worker-capture", { ...blockedByClosed })] });
  const causes = orders.map((o) => o.cause);
  assert.ok(causes.includes("blocker-cleared"),
    "the gate could see the row become runnable and, before this, had nobody to tell");
  assert.equal(orders.find((o) => o.cause === "blocker-cleared")?.session, "worker-capture");
});

const T2741 = Date.parse("2026-09-27T19:00:00Z");
/** #1756's own shape: `ceo` holds it, and both declared blockers closed at `T2741`. */
const row1756 = () => heldRow(1756, "ceo",
  { blockedBy: { nodes: [{ number: 1931, state: "CLOSED" }, { number: 1959, state: "CLOSED" }] } });
const closedAt1756 = new Map([[1931, T2741], [1959, T2741]]);
const FIRST_1756_KEY = "ceo/blocker-cleared/row-1756/1931.1959";

test("#2741: a fresh clearing is asked at once under the pre-backoff key, then falls silent inside the window", () => {
  const [first] = blockerClearedOrders([row1756()], TODAY, T2741 + 20 * 60_000, { closings: closedAt1756 });
  assert.equal(first?.causeKey, FIRST_1756_KEY,
    "POSITIVE CONTROL: shipping this does not re-fire every key already in the ledger");
  assert.deepEqual(blockerClearedOrders([row1756()], TODAY, T2741 + 3 * HOUR_MS, { closings: closedAt1756 }), [],
    "an unanswered clearing is NOT re-asked on the old twenty-minute or two-hour TTL");
  const [second] = blockerClearedOrders([row1756()], TODAY, T2741 + 6 * HOUR_MS + 60_000, { closings: closedAt1756 });
  assert.equal(second?.causeKey, `${FIRST_1756_KEY}@6h`,
    "the same row IS asked again at the schedule's next horizon, under a NEW key");
});

test("#2741: with no closing times (an old caller, or a refused read), every ask is the unstaged first one", () => {
  for (const now of [T2741 + 20 * 60_000, T2741 + 3 * HOUR_MS, T2741 + 40 * HOUR_MS]) {
    assert.deepEqual(blockerClearedOrders([row1756()], TODAY, now).map((o) => o.causeKey), [FIRST_1756_KEY],
      `now=${now}`);
  }
});

test("#2741: decide() passes the closing times through, and without them behaves as before", () => {
  const state = { prs: [], readyRows: [], openRows: [row1756()] };
  const asked = (closings?: Map<number, number> | null) =>
    decide({ ...state, ...(closings === undefined ? {} : { closings }) })
      .filter((o) => o.cause === "blocker-cleared").length;
  assert.equal(asked(), 1, "a caller that passes nothing gets the unstaged ask");
  assert.equal(asked(new Map([[1931, Date.now() - 30 * HOUR_MS], [1959, Date.now() - 30 * HOUR_MS]])), 0,
    "and one that passes closing times gets the backoff: 30h after the clearing is between the 24h and 72h asks");
  assert.equal(asked(new Map([[1931, Date.now() - 5 * 60_000], [1959, Date.now() - 5 * 60_000]])), 1,
    "POSITIVE CONTROL: a fresh clearing is still asked");
});

test("#2741: THROUGH wake's ledger, no window's causeKey is delivered enough times on its own to escalate", () => {
  const TICK = 2 * 60_000;
  const judgment = new Set(JUDGMENT_CAUSES);
  let ledger = "";
  for (let now = T2741 + TICK; now <= T2741 + 30 * HOUR_MS; now += TICK) {
    const live = readLedger("ledger", () => ledger, now, judgment);
    const orders = undelivered(blockerClearedOrders([row1756()], TODAY, now, { closings: closedAt1756 }), live);
    for (const o of orders) ledger += `${now}\t${o.causeKey}\n`;
  }
  const counts = deliveryCounts("ledger", () => ledger);
  assert.deepEqual([...counts.keys()].sort(), [FIRST_1756_KEY, `${FIRST_1756_KEY}@24h`, `${FIRST_1756_KEY}@6h`],
    "the ladder still asks three times over thirty hours -- it is a backoff, not a silence");
  for (const [key, deliveries] of counts) {
    assert.ok(deliveries < MAX_DELIVERIES, `${key} was delivered ${deliveries} times on ONE unchanged key -- #1756 escalated `
      + `at exactly ${MAX_DELIVERIES}, and a window that changes the key every time it re-asks cannot reach that cap`);
  }
});

test("#2741: the SAME replay on the pre-#2741 key (no backoff) is what actually escalated #1756", () => {
  const TICK = 2 * 60_000;
  const judgment = new Set(JUDGMENT_CAUSES);
  let ledger = "";
  for (let now = T2741 + TICK; now <= T2741 + 30 * HOUR_MS; now += TICK) {
    const live = readLedger("ledger", () => ledger, now, judgment);
    const orders = undelivered(blockerClearedOrders([row1756()], TODAY, now), live);
    for (const o of orders) ledger += `${now}\t${o.causeKey}\n`;
  }
  const counts = deliveryCounts("ledger", () => ledger);
  assert.deepEqual([...counts.keys()], [FIRST_1756_KEY], "one key for the whole span, with no closing times");
  assert.ok((counts.get(FIRST_1756_KEY) ?? 0) >= MAX_DELIVERIES,
    "and delivered at least six times on it -- the run this row's #2741 backoff must not reproduce");
});

test("#2741: anyBlockerClearingCandidate is the gate `main` pays `readRecentlyClosed` on", () => {
  assert.equal(anyBlockerClearingCandidate([row1756()], TODAY, T2741 + 60_000), true,
    "POSITIVE CONTROL: a claimed row whose blockers just cleared is exactly what `closingsWhenRowsCleared` must pay for");
  assert.equal(anyBlockerClearingCandidate([heldRow(1908, "worker-capture")], TODAY), false,
    "a row that never declared a blocker is not a candidate");
  assert.equal(anyBlockerClearingCandidate([heldRow(1908, "worker-capture",
    { blockedBy: { nodes: [{ number: 1948, state: "CLOSED" }, { number: 1918, state: "OPEN" }] } })], TODAY), false,
    "one still-open blocker is not a clearing -- the same positive control on the negative blockerClearedOrders pins");
  assert.equal(anyBlockerClearingCandidate([{ number: 1908, labels: [{ name: "ready" }], ...blockedByClosed }], TODAY),
    false, "an UNCLAIMED row is `unclaimedClearings`'s population, not this one");
  const held = heldRow(2114, "worker-judge", { ...blockedByClosed, body: "Fleet-hold-until: 2026-09-23T22:00:00Z" });
  assert.equal(anyBlockerClearingCandidate([held], TODAY, NOW), false,
    "a row the FLEET holds is not a candidate until the hold passes, matching `blockerClearedOrders` itself");
});

type Row = ReturnType<typeof heldRow>;

testEach("#2780: a CLAIMED row that is WAITING, so its cleared blockers order no pick-up", [
  {
    name: "#2780: a CLAIMED row labelled `needs:chairman` is WAITING, so its cleared blockers order no pick-up",
    row: () => heldRow(2623, "worker-2623", { ...blockedByClosed,
      labels: [{ name: "in-progress" }, { name: "session:worker-2623" }, { name: CHAIRMAN_LABEL }] }),
    deepMessage: "#2623 was told to PICK IT BACK UP at every re-ask for a row whose one remaining step was the chairman's",
    candidateMessage: "`main` pays `readRecentlyClosed` on this predicate, so it must not count the row either",
    control: () => heldRow(2623, "worker-2623", blockedByClosed),
    check: (_row: Row, control: Row) => {
      assert.equal(blockerClearedOrders([control], TODAY).length, 1,
        "POSITIVE CONTROL: without `needs:chairman` the same claimed row still reaches its holder");
      assert.equal(anyBlockerClearingCandidate([control], TODAY), true, "and is still a candidate");
    },
  },
  {
    name: "#2780: a CLAIMED row labelled `parked` is WAITING on `ceo`, so its cleared blockers order no pick-up",
    row: () => heldRow(2568, "worker-2568", { ...blockedByClosed,
      labels: [{ name: "in-progress" }, { name: "session:worker-2568" }, { name: PARKED_LABEL }] }),
    deepMessage: "a parked claimed row is scheduled by `ceo`, and a cleared blocker is not the event that resumes it",
    candidateMessage: "nor is it a candidate for the closings read",
    control: () => heldRow(2568, "worker-2568", blockedByClosed),
    check: (parked: Row, control: Row) => {
      assert.equal(blockerClearedOrders([control], TODAY).length, 1,
        "POSITIVE CONTROL: without `parked` the same claimed row still reaches its holder");
      assert.equal(blockerClearedOrders([parked, heldRow(2569, "worker-2569", blockedByClosed)], TODAY)
        .map((o) => o.session).join(), "worker-2569", "only the labelled row of a mixed set is dropped");
    },
  },
], (scenario) => {
  const row = scenario.row();
  assert.deepEqual(blockerClearedOrders([row], TODAY), [], scenario.deepMessage);
  assert.equal(anyBlockerClearingCandidate([row], TODAY), false, scenario.candidateMessage);
  scenario.check(row, scenario.control());
});

/**
 * An unclaimed backlog row -- the population `blocker-cleared` cannot see, by the one label it lacks.
 * @param rowNumber the row's issue number
 * @param extra fields added to the row, such as its `blockedBy` or `body`
 */
const backlogRow = (rowNumber: number, extra: Record<string, unknown> = {}) => ({
  number: rowNumber,
  title: "a row whose blocker closed",
  labels: [{ name: "backlog" }, { name: "lane:any" }],
  ...extra,
});

test("#2139: the three shapes that are NOT a clearing, against the one that is", () => {
  assert.deepEqual(unclaimedBlockerClearedOrders([backlogRow(1998)], TODAY), [],
    "a row that never declared a blocker is not freshly unblocked -- without this, every backlog row in "
    + "the tracker is announced on the first tick after this ships");
  assert.deepEqual(unclaimedBlockerClearedOrders([backlogRow(1998,
    { blockedBy: { nodes: [{ number: 1993, state: "CLOSED" }, { number: 1918, state: "OPEN" }] } })], TODAY), [],
    "the LAST condition to clear is the one that frees a row");
  assert.deepEqual(unclaimedBlockerClearedOrders([backlogRow(1998,
    { ...blockedByClosed, body: "Not-before: 2026-09-30" })], TODAY), [],
    "its `blockedBy` cleared and its `Not-before:` did not -- `waitingOn` is asked in full");
  assert.deepEqual(unclaimedBlockerClearedOrders([{ ...backlogRow(1998), ...blockedByClosed,
    labels: [{ name: "backlog" }, { name: `${ANSWER_PREFIX}ceo` }] }], TODAY), [],
    "#2005's rule: a row waiting on a ruling must not be made to look free");
  assert.equal(unclaimedBlockerClearedOrders([backlogRow(1998, blockedByClosed)], TODAY).length, 1,
    "POSITIVE CONTROL: the genuinely runnable row still reaches product-manager");
});

testEach("#2583: a row labelled `needs:chairman` is WAITING, so its cleared blockers order no promotion", [
  { name: "needs:chairman (#2583)", number: 2561, label: CHAIRMAN_LABEL,
    waiting: "#2561 was ordered to `product-manager` at every re-ask for a row whose first step was impossible",
    control: "POSITIVE CONTROL: without `needs:chairman` the same row still reaches product-manager" },
  { name: "parked (#2653)", number: 2568, label: PARKED_LABEL,
    waiting: "a parked row was ordered to `product-manager` for promotion, and again at every re-ask",
    control: "POSITIVE CONTROL: without `parked` the same row still reaches product-manager" },
], (scenario) => {
  const labelled = { ...backlogRow(scenario.number, blockedByClosed),
    labels: [{ name: "backlog" }, { name: "lane:any" }, { name: scenario.label }] };
  assert.deepEqual(unclaimedBlockerClearedOrders([labelled], TODAY), [], scenario.waiting);
  assert.equal(unclaimedClearings([labelled], TODAY).length, 0,
    "`main` reads this population before paying for `readRecentlyClosed`, so it must not count the row either");
  assert.equal(unclaimedBlockerClearedOrders([{ ...labelled,
    labels: [{ name: "backlog" }, { name: "lane:any" }] }], TODAY).length, 1, scenario.control);
});

test("#2139: a CLAIMED row is `blocker-cleared`'s, and a `ready` row is already offered", () => {
  const claimed = { ...backlogRow(1908), ...blockedByClosed,
    labels: [{ name: "in-progress" }, { name: "session:worker-capture" }] };
  assert.deepEqual(unclaimedBlockerClearedOrders([claimed], TODAY), [],
    "the two causes address different populations and must not be collapsed: this one would tell "
    + "`product-manager` to promote a row somebody is already building");
  assert.equal(blockerClearedOrders([claimed], TODAY).length, 1,
    "POSITIVE CONTROL on that exclusion -- the claimed row is not dropped, it is the other cause's");
  assert.deepEqual(unclaimedBlockerClearedOrders([{ ...backlogRow(1998), ...blockedByClosed,
    labels: [{ name: "ready" }, { name: "lane:any" }] }], TODAY), [],
    "`ready-row-unclaimed` owns a row that is already on the shelf");
});

test("#2139: a row hidden by a NOT_PICKABLE label is REPORTED with the label named, never as free", () => {
  const [order] = unclaimedBlockerClearedOrders([{ ...backlogRow(1561), ...blockedByClosed,
    labels: [{ name: "backlog" }, { name: "blocked" }] }], TODAY);
  assert.ok(order, "excluding it is how #1561 sat 4h30m after its own edge cleared");
  assert.match(order?.prompt ?? "", /IT STILL CARRIES `blocked`/,
    "the order must not report a row that nothing will pick up as free");
  assert.match(order?.prompt ?? "", /Take the label off if its condition has become true/, "and it names the one edit that answers it");
  assert.match(order?.prompt ?? "", /if the wait is real, record it in\s+one of the three fields above, so that it clears itself/);
  assert.doesNotMatch(order?.prompt ?? "", /a person/);
  assert.doesNotMatch(order?.prompt ?? "", /4h30m|2026-09-23/, "the cost of the 2026-09-23 incident lives in the builder's comment, not the order (#3444)");
  const clean = unclaimedBlockerClearedOrders([backlogRow(1998, blockedByClosed)], TODAY);
  assert.doesNotMatch(clean[0]?.prompt ?? "", /IT STILL CARRIES/,
    "POSITIVE CONTROL on the sentence: a row with nothing hiding it does not carry the warning, so the "
    + "assertion above is not matching text every order has");
});

test("#2139: the cause is in the CAUSES contract wake.ts routes on, and is START and JUDGMENT", () => {
  assert.ok(CAUSES.includes("unclaimed-blocker-cleared"),
    "a cause the gate computes and does not publish reaches nobody, which is this row's entire subject -- "
    + "and worker-profile refuses an unlisted cause at run time");
  assert.ok(START_CAUSES.includes("unclaimed-blocker-cleared"),
    "nobody holds this row, so promoting it is the org TAKING ON work -- the line the partition draws");
  assert.ok(JUDGMENT_CAUSES.includes("unclaimed-blocker-cleared"),
    "\"it stays in backlog\" does not stop being true twenty minutes later; an ACTION expiry would re-ask "
    + "it for ever, which is the treadmill measured on lane-backlog-unpromoted");
});

test("#2139: decide() routes it, and NOT behind an empty-shelf gate", () => {
  const orders = decide({ prs: [], readyRows: [readyRow(2222)],
    openRows: [backlogRow(1998, blockedByClosed)] });
  const order = orders.find((o) => o.cause === "unclaimed-blocker-cleared");
  assert.equal(order?.session, "product-manager",
    "the Ready queue was NOT empty on 2026-09-23 -- four rows -- which is exactly why `ready-queue-empty` "
    + "stayed silent while six rows sat runnable. Depth is not throughput.");
  const causes = orders.map((o) => o.cause);
  assert.ok(causes.indexOf("ready-row-unclaimed") < causes.indexOf("unclaimed-blocker-cleared"),
    "behind the offers: a row already on the shelf can be claimed this minute, this one needs promoting");
  assert.deepEqual(decide({ prs: [], readyRows: [readyRow(2222)],
    openRows: [backlogRow(1998, blockedByClosed)], drain: true })
    .filter((o) => o.cause === "unclaimed-blocker-cleared"), [],
    "a transfer window stops the org taking on work, and this is the plainest case of taking some on");
});

const HOUR = 60 * 60 * 1000;
const T0 = Date.parse("2026-09-23T22:00:00Z");
/**
 * A backlog row whose blocker #2139 closed at `T0`, and the closing times that say so.
 * @param n the row's issue number
 */
const clearedRow = (n: number) => backlogRow(n, { blockedBy: { nodes: [{ number: 2139, state: "CLOSED" }] } });
const closedAtT0 = new Map([[2139, T0]]);
const askKeys = (rows: object[], now: number, closings: Map<number, number> | null = closedAtT0) =>
  unclaimedBlockerClearedOrders(rows, TODAY, { closings, now }).map((o) => o.causeKey);
const FIRST_KEY = "product-manager/unclaimed-blocker-cleared/row-2161/2139";

test("#2286: the schedule -- each window is one ask, the ladder is 0/6h/24h and the tail never ends", () => {
  const at = (h: number, m = 0) => promotionAskWindow(h * HOUR + m * 60_000)?.suffix;
  assert.equal(at(0), "", "the clearing itself is asked AT ONCE, and its key is the pre-#2286 key");
  assert.equal(at(1, 59), "", "still the first window a minute before it closes");
  assert.equal(at(2), undefined, "between asks nothing is emitted: this is the silence that ends the treadmill");
  assert.equal(at(5, 59), undefined);
  assert.equal(at(6), "@6h", "the second ask");
  assert.equal(at(8), undefined);
  assert.equal(at(24), "@24h", "the third");
  assert.equal(at(48), undefined);
  assert.equal(at(72), "@72h", "the tail begins");
  assert.equal(at(144), "@144h", "and every 72h after, FOR EVER -- ceo's first constraint: never silent");
  assert.equal(at(24 * 365 + 6), undefined, "a year on it is between asks, not switched off...");
  assert.notEqual(promotionAskWindow(72 * 40 * HOUR)?.suffix, undefined, "...and asked again at a later multiple");
  assert.equal(promotionAskWindow(-5 * HOUR)?.suffix, "", "a closing stamped in the future (clock skew) is a fresh one");
  assert.deepEqual([...PROMOTION_ASK_OFFSETS_MS], [0, 6 * HOUR, 24 * HOUR], "the ladder, in one place");
  assert.equal(PROMOTION_ASK_PERIOD_MS, 72 * HOUR);
});

test("#2286: the window is EXACTLY the wake ledger's judgment TTL -- that equality is the whole mechanism", () => {
  assert.equal(PROMOTION_ASK_WINDOW_MS, JUDGMENT_TTL_MS,
    "shorter would still ask once per window; longer lets the TTL re-ask INSIDE a window, which is the "
    + "treadmill. `wake.ts` imports the gate, so the gate cannot import this number: a test holds both.");
});

test("#2286: a FRESH clearing is asked at once, then again at each horizon -- and not between", () => {
  const row = [clearedRow(2161)];
  assert.deepEqual(askKeys(row, T0 + 20 * 60_000), [FIRST_KEY],
    "POSITIVE CONTROL: the first ask is immediate and byte-identical to the unstaged key, so shipping "
    + "this does not re-fire every key already in the ledger");
  assert.deepEqual(askKeys(row, T0 + 3 * HOUR), [], "an unanswered order is NOT re-asked on the TTL");
  assert.deepEqual(askKeys(row, T0 + 6 * HOUR + 60_000), [`${FIRST_KEY}@6h`],
    "POSITIVE CONTROL: the same row IS asked again after the schedule's horizon, under a NEW key");
  assert.deepEqual(askKeys(row, T0 + 30 * HOUR), [], "and stays quiet between the later ones");
  assert.deepEqual(askKeys(row, T0 + 25 * HOUR), [`${FIRST_KEY}@24h`]);
  assert.deepEqual(askKeys(row, T0 + 73 * HOUR), [`${FIRST_KEY}@72h`]);
});

test("#2286: a CHANGED cleared set is a new question, delivered at once whatever the old one's age", () => {
  const twice = backlogRow(2161, { blockedBy: { nodes: [{ number: 2139, state: "CLOSED" },
    { number: 2186, state: "CLOSED" }] } });
  const closings = new Map([[2139, T0], [2186, T0 + 30 * HOUR]]);
  assert.deepEqual(askKeys([twice], T0 + 30.5 * HOUR, closings),
    ["product-manager/unclaimed-blocker-cleared/row-2161/2139.2186"],
    "the row was blocked again and cleared again: its anchor is the LAST closing, its key names the new "
    + "set, so it reaches `product-manager` immediately instead of waiting for the old set's next horizon");
  assert.deepEqual(askKeys([clearedRow(2161)], T0 + 30.5 * HOUR, closings), [],
    "CONTROL: the old set, unchanged, is still in its silence at the same instant");
});

test("#2286: a row whose ANSWER has been written is not asked at all, even inside a window", () => {
  const now = T0 + 20 * 60_000;
  const inside = (extra: Record<string, unknown>) => askKeys([{ ...clearedRow(2161), ...extra }], now);
  assert.equal(inside({}).length, 1, "POSITIVE CONTROL: the same row, unanswered, is inside its first window");
  assert.deepEqual(inside({ labels: [{ name: "ready" }] }), [], "`ready` is the promotion");
  assert.deepEqual(inside({ body: "Not-before: 2099-01-01T00:00:00Z" }), [], "a `Not-before:` is an answer");
  const hourAfterNow = new Date(now + 100 * 60_000).toISOString().replace(".000Z", "Z");
  assert.deepEqual(inside({ body: `Not-before: ${hourAfterNow}` }), [], "an HOUR-form `Not-before:` is read at `now`");
  assert.equal(inside({ body: `Not-before: ${new Date(now - 60_000).toISOString().replace(".000Z", "Z")}` }).length, 1,
    "POSITIVE CONTROL: the same wait a minute in the past has lapsed at `now`, so the row IS asked");
  assert.deepEqual(inside({ labels: [{ name: "backlog" }, { name: `${ANSWER_PREFIX}ceo` }] }), [],
    "`answer:<session>` is an answer");
  assert.deepEqual(inside({ blockedBy: { nodes: [{ number: 2139, state: "CLOSED" },
    { number: 2186, state: "OPEN" }] } }), [], "a new open `blockedBy` edge is an answer");
});

test("#2286: a refused closing-time read FAILS OPEN to the unstaged ask, never to silence", () => {
  assert.deepEqual(askKeys([clearedRow(2161)], T0 + 20 * 60_000, null), [FIRST_KEY],
    "no closing time means the gate cannot tell a fresh clearing from an old one, and silencing a fresh "
    + "one is the 16h09m stranding #2139 ended");
  assert.deepEqual(askKeys([clearedRow(2161)], T0 + 3 * HOUR, null), [FIRST_KEY],
    "it is today's behaviour, TTL and all -- degraded, not dropped");
  const world = seedWorld();
  world.failures.set("recentlyClosedRowsOf", new Error("rate limited"));
  assert.equal(readRecentlyClosed(noGh), null, "a refusal is null");
  world.failures.clear();
  world.rows.set(2139, fakeRow(world, 2139, { state: "CLOSED", closedAt: "2026-09-23T22:00:00Z" }));
  world.rows.set(7, fakeRow(world, 7, { state: "CLOSED", closedAt: "not a date" }));
  const read = readRecentlyClosed(noGh);
  assert.deepEqual([...(read ?? [])], [[2139, T0]], "POSITIVE CONTROL: a good read maps number to epoch ms, "
    + "and a row with no usable stamp is left out rather than read as the epoch");
});

test("#2286: a blocker older than the closed-rows window lands on the wall-clock grid, not on a fresh ask", () => {
  const row = [clearedRow(2161)];
  const unknown = new Map<number, number>();
  assert.deepEqual(askKeys(row, Date.parse("2026-09-23T12:00:00Z"), unknown), [],
    "an unknown closing is OLD, so 12:00Z on a day that is not a 72h multiple is between asks");
  const grid = Math.ceil(Date.parse("2026-09-23T12:00:00Z") / PROMOTION_ASK_PERIOD_MS) * PROMOTION_ASK_PERIOD_MS;
  assert.equal(askKeys(row, grid + 60_000, unknown).length, 1,
    "POSITIVE CONTROL: and it is asked once per 72h, so an old clearing is never silent either");
});

test("#2286: decide() passes the closing times through, and without them behaves as before", () => {
  const state = { prs: [], readyRows: [readyRow(2222)], openRows: [clearedRow(2161)] };
  const asked = (closings?: Map<number, number> | null) =>
    decide({ ...state, ...(closings === undefined ? {} : { closings }) })
      .filter((o) => o.cause === "unclaimed-blocker-cleared").length;
  assert.equal(asked(), 1, "a caller that passes nothing gets the unstaged ask");
  assert.equal(asked(new Map([[2139, Date.now() - 30 * HOUR + 3 * 60_000]])), 0,
    "and one that passes closing times gets the backoff: 30h after the clearing is between the 24h and 72h asks");
  assert.equal(asked(new Map([[2139, Date.now() - 5 * 60_000]])), 1, "POSITIVE CONTROL: a fresh one is asked");
});

test("#2286: THROUGH wake's ledger, ten hours of an unanswered row is 2 deliveries, not 6", () => {
  const row = [clearedRow(2161)];
  const TICK = 10 * 60_000;
  const judgment = new Set(JUDGMENT_CAUSES);
  const replay = (closings: Map<number, number> | null) => {
    let ledger = "";
    let delivered = 0;
    for (let now = T0 + TICK; now <= T0 + 10 * HOUR; now += TICK) {
      const live = readLedger("ledger", () => ledger, now, judgment);
      const orders = undelivered(unclaimedBlockerClearedOrders(row, TODAY, { closings, now }), live);
      for (const o of orders) { ledger += `${now}\t${o.causeKey}\n`; delivered += 1; }
    }
    return delivered;
  };
  assert.equal(replay(null), 5,
    "POSITIVE CONTROL: with no backoff the SAME loop reproduces the measured treadmill -- one delivery "
    + "per two-hour TTL -- so the 2 below is the schedule, not a loop that cannot deliver");
  assert.equal(replay(closedAtT0), 2, "the first ask, and the six-hour one -- and nothing between");
});

const CLAIM_RECORD = { id: "IC_claim", body: "<!-- row-claim: claim record -->\n**Claim record** -- claimed by `worker-capture`." };
const CONSTRAINT = { id: "IC_constraint",
  body: "## CONSTRAINT\n\n`ceo`'s ruling: this row may NOT be implemented by granting a token." };
const BUILD_REPORT = { id: "IC_build", body: "Built as draft #2105. The Acceptance passes at `0da227db0`." };

/**
 * A claimed row, with the comment page `readClaimedRowComments` would have returned for it.
 * A cause that fired on any comment would wake the holder for their own claim record and build report, so the match stays narrow.
 * @param n the row's issue number
 * @param comments the comments the page returns for it
 */
const withComments = (n: number, comments: { id: string; body: string }[]) => [{ number: n, comments }];

test("#2110: a `## CONSTRAINT` comment posted after the claim wakes the SESSION THAT HOLDS THE ROW", () => {
  const [order] = claimedRowAmendedOrders([heldRow(2099, "worker-capture")],
    withComments(2099, [CLAIM_RECORD, BUILD_REPORT, CONSTRAINT]));
  assert.equal(order?.session, "worker-capture",
    "read from the row's own `session:` label -- no address book, which is why this is the gate's "
    + "question and not a messaging one");
  assert.equal(order?.cause, "claimed-row-amended");
  assert.equal(order?.causeKey, "worker-capture/claimed-row-amended/row-2099/IC_constraint",
    "keyed on the MARKER, so a second constraint is a second question and an unchanged row is silent");
  assert.match(order?.prompt ?? "", /## CONSTRAINT/,
    "the prompt names what changed; a woken turn that has to survey the row is a tick with extra steps");
});

test("#2110: an ORDINARY comment on a claimed row emits nothing -- a claim record, a build report", () => {
  assert.deepEqual(claimedRowAmendedOrders([heldRow(2099, "worker-capture")],
    withComments(2099, [CLAIM_RECORD, BUILD_REPORT])), [],
    "the marker is DECLARED and parsed, never inferred from prose");
  assert.deepEqual(claimedRowAmendedOrders([heldRow(2099, "worker-capture")], withComments(2099, [])), [],
    "and a claimed row with no comments at all is not an amendment either");
});

test("#2110: a constraint the row ALREADY CARRIED at claim time is not news -- the record is the clock", () => {
  assert.deepEqual(claimedRowAmendedOrders([heldRow(2099, "worker-capture")],
    withComments(2099, [CONSTRAINT, CLAIM_RECORD])), [],
    "it was there to be read when the row was taken; this cause is about a row moving UNDER a holder");
  assert.deepEqual(constraintsAfterClaim([CONSTRAINT, CLAIM_RECORD, BUILD_REPORT]), []);
  assert.deepEqual(constraintsAfterClaim([CONSTRAINT, CLAIM_RECORD, CONSTRAINT]).map((c) => c.id),
    ["IC_constraint"], "the SECOND claim is the anchor, and the constraint after it still counts");
});

test("#2110: a comment that QUOTES the marker is not a constraint -- mention versus use", () => {
  const quoting = { id: "IC_meta",
    body: "I am adding a cause that fires on a `## CONSTRAINT` heading -- see #2110 for the shape." };
  assert.deepEqual(claimedRowAmendedOrders([heldRow(2110, "worker-capture")],
    withComments(2110, [CLAIM_RECORD, quoting])), [],
    "anchored to a line start, or this repo's own announcement of the feature triggers it");
  assert.ok(CONSTRAINT_COMMENT_MARKER === "## CONSTRAINT",
    "the literal #2099 actually used at 10:22:34Z, before this cause existed to read it");
});

test("#2110: a `Constraint:` line in the ROW BODY is the other declared spelling", () => {
  const [order] = claimedRowAmendedOrders(
    [heldRow(1234, "orchestrator", { body: "## What is wrong\n\nConstraint: no new unconditional read.\n" })],
    withComments(1234, [CLAIM_RECORD]));
  assert.equal(order?.cause, "claimed-row-amended");
  assert.match(order?.prompt ?? "", /Constraint: no new unconditional read\./,
    "the whole line is quoted back, so the woken turn does not have to go and find it");
  assert.ok(CONSTRAINT_BODY_PREFIX === "Constraint:",
    "the `Acceptance:`/`Closes:`/`Not-before:` family's shape -- a declared, parsed body field");
});

test("#2110: a REPLACED body constraint is a new question, because the key is the LINE and not its presence", () => {
  const keyFor = (line: string) => claimedRowAmendedOrders(
    [heldRow(1234, "orchestrator", { body: `${line}\n` })], withComments(1234, [CLAIM_RECORD]))[0]?.causeKey;
  const first = keyFor("Constraint: no new unconditional read.");
  const second = keyFor("Constraint: no new unconditional read, and no per-row call.");
  assert.ok(first && second, "both must produce an order at all, or this compares two silences");
  assert.notEqual(first, second,
    "keying on mere PRESENCE would make a row whose constraint was rewritten look unchanged -- and the "
    + "rewrite is exactly the amendment a holder must be told about");
});

test("#2110: #1918 gained an open `blockedBy` on #2100 while `orchestrator` held it", () => {
  const [order] = claimedRowAmendedOrders(
    [heldRow(1918, "orchestrator", { blockedBy: { nodes: [{ number: 2100, state: "OPEN" }] } })],
    withComments(1918, [CLAIM_RECORD]));
  assert.equal(order?.session, "orchestrator");
  assert.equal(order?.causeKey, "orchestrator/claimed-row-amended/row-1918/blocked.2100");
  assert.match(order?.prompt ?? "", /#2100/, "the prompt names the blocker, not just the fact of one");
});

test("#2110: a CLOSED blocker is not an amendment -- `blocker-cleared` owns that direction", () => {
  assert.deepEqual(claimedRowAmendedOrders([heldRow(1908, "worker-capture", { ...blockedByClosed })],
    withComments(1908, [CLAIM_RECORD])), [],
    "this cause says a row got HARDER; the row getting easier is #2027's, and emitting both would wake "
    + "a holder twice for one event");
  assert.deepEqual(amendmentsOn({ number: 1908, ...blockedByClosed }, [CLAIM_RECORD]), []);
});

test("#2110: an UNCLAIMED row is outside this cause entirely -- there is nobody it is news to", () => {
  const constrained = withComments(2099, [CLAIM_RECORD, CONSTRAINT]);
  assert.deepEqual(claimedRowAmendedOrders([{ number: 2099, labels: [{ name: "ready" }] }], constrained), [],
    "a constraint on a free row is read by whoever claims it -- that is what claiming a row is");
  assert.deepEqual(claimedRowAmendedOrders([{ number: 2099, labels: [{ name: "in-progress" }] }], constrained), [],
    "a claim with no `session:` label names nobody, and waking a session called \"\" is an order with "
    + "nowhere to go");
  assert.deepEqual(claimedRowAmendedOrders(
    [{ number: 2099, labels: [{ name: "was-ready" }, { name: "session:worker-capture" }] }], constrained), [],
    "the claim label is what says a session is HOLDING the row");
});

test("#2110: an unchanged row mints the SAME key every tick, and a second constraint mints a new one", () => {
  const row = heldRow(2099, "worker-capture");
  const once = claimedRowAmendedOrders([row], withComments(2099, [CLAIM_RECORD, CONSTRAINT]));
  const twice = claimedRowAmendedOrders([row], withComments(2099, [CLAIM_RECORD, CONSTRAINT]));
  assert.deepEqual(once, twice,
    "byte-identical, so the waker's ledger deduplicates it -- that is what lets this gate be stateless");
  const second = { id: "IC_constraint2", body: "## CONSTRAINT\n\nAnd it must not add an unconditional read." };
  const after = claimedRowAmendedOrders([row], withComments(2099, [CLAIM_RECORD, CONSTRAINT, second]));
  assert.notEqual(after[0]?.causeKey, once[0]?.causeKey,
    "a SECOND constraint is a second order -- the newest marker names the key, so the dedupe stops matching");
});

test("#2182: it is a JUDGMENT cause -- its answer is durable, so an unchanged row is not re-asked", () => {
  assert.ok(CAUSES.includes("claimed-row-amended"),
    "it must be in CAUSES or worker-profile refuses it at run time");
  assert.ok(JUDGMENT_CAUSES.includes("claimed-row-amended"),
    "a holder who has decided to wait reaches the same answer on every re-ask");
  assert.ok(!START_CAUSES.includes("claimed-row-amended"),
    "FINISH: its subject is a row the session already holds");
});

test("#2182: the UNCHANGED marker set goes quiet past the action clock, and a CHANGED one does not", () => {
  const row = heldRow(2099, "worker-capture");
  const unchanged = claimedRowAmendedOrders([row], withComments(2099, [CLAIM_RECORD, CONSTRAINT]));
  const key = unchanged[0]?.causeKey ?? "";
  assert.equal(key, "worker-capture/claimed-row-amended/row-2099/IC_constraint",
    "the key this test suppresses is the one the gate really mints");

  const at = Date.parse("2026-09-23T15:29:26Z");
  const ledger = `${at}\t${key}\n`;
  const read = () => ledger;
  const live = (now: number) => readLedger("/ledger", read as never, now, new Set(JUDGMENT_CAUSES));

  assert.ok(live(at + WAKE_TTL_MS + 60_000).has(key),
    "31 minutes on, an unchanged wait must not buy another model turn to reach the same conclusion");
  assert.ok(live(at + JUDGMENT_TTL_MS - 60_000).has(key), "still silent just inside the judgment window");
  assert.ok(!live(at + JUDGMENT_TTL_MS + 1).has(key), "and it IS re-offered once the window closes");

  const second = { id: "IC_constraint2", body: "## CONSTRAINT\n\nAnd it must not add an unconditional read." };
  const changed = claimedRowAmendedOrders([row], withComments(2099, [CLAIM_RECORD, CONSTRAINT, second]));
  const changedKey = changed[0]?.causeKey ?? "";
  assert.notEqual(changedKey, key, "a second constraint is a second question");
  assert.ok(!live(at + 60_000).has(changedKey),
    "one minute later, a CHANGED marker set reaches the holder on the next tick -- the half a careless "
    + "fix would break by keying on the row instead of on what it carries");
});

test("#2110: two markers on one row are ONE order naming both, keyed on the pair", () => {
  const [order, ...rest] = claimedRowAmendedOrders(
    [heldRow(1918, "orchestrator", { blockedBy: { nodes: [{ number: 2100, state: "OPEN" }] } })],
    withComments(1918, [CLAIM_RECORD, CONSTRAINT]));
  assert.deepEqual(rest, [], "one row, one order");
  assert.equal(order?.causeKey, "orchestrator/claimed-row-amended/row-1918/IC_constraint+blocked.2100");
  assert.match(order?.prompt ?? "", /and an open `blockedBy` edge on #2100/);
});

test("#2110: the per-tick cap applies, so one bad morning cannot wake a session nine times", () => {
  const rows = Array.from({ length: MAX_ROW_ORDERS_PER_TICK + 3 },
    (_unused, i) => heldRow(3000 + i, "worker-capture", { body: "Constraint: read this.\n" }));
  assert.equal(claimedRowAmendedOrders(rows, []).length, MAX_ROW_ORDERS_PER_TICK);
});

test("#2110: claimed-row-amended is a FINISH cause, and a drain is where withholding it costs most", () => {
  assert.ok(CAUSES.includes("claimed-row-amended"),
    "it must be in CAUSES or worker-profile refuses it at run time");
  assert.ok(!START_CAUSES.includes("claimed-row-amended"),
    "its subject is a row the session ALREADY HOLDS -- and a window exists to LAND work in flight, which "
    + "is exactly when a build finished against an unread rule is least affordable");
});

test("#2110: decide() routes it, ahead of blocker-cleared and every cause that offers new work", () => {
  const held = heldRow(2099, "worker-capture", { ...blockedByClosed });
  const orders = decide({ prs: [], readyRows: [], openRows: [held],
    claimedComments: withComments(2099, [CLAIM_RECORD, CONSTRAINT]) });
  const causes = orders.map((o) => o.cause);
  assert.ok(causes.includes("claimed-row-amended"),
    "before this, the gate could see the row change and had nobody to tell");
  assert.ok(causes.indexOf("claimed-row-amended") < causes.indexOf("blocker-cleared"),
    "an unread constraint means work in progress is being done against a rule nobody applied; a cleared "
    + "blocker merely means work can start again and loses nothing by waiting a tick");
  assert.equal(orders.find((o) => o.cause === "claimed-row-amended")?.session, "worker-capture");
});

test("#2110: a caller that could not read the comments still sees the body and edge markers", () => {
  assert.deepEqual(decide({ prs: [], readyRows: [],
    openRows: [heldRow(2099, "worker-capture")] }).map((o) => o.cause), [],
    "no comments, no body line, no open edge -- nothing to say");
  const [order] = claimedRowAmendedOrders(
    [heldRow(1918, "orchestrator", { blockedBy: { nodes: [{ number: 2100, state: "OPEN" }] } })], []);
  assert.equal(order?.cause, "claimed-row-amended",
    "the edge rides the read that already happened, so a refused comments page cannot silence it");
});

test("#2110: the claimed-row read is ONE call, filtered server-side, and refuses to `null`", () => {
  const calls: string[][] = [];
  const rows = readClaimedRowComments((args: string[]) => {
    calls.push(args);
    return connectionOf([{ number: 2099, comments: [CLAIM_RECORD] }]);
  });
  assert.equal(calls.length, 1, "one call for the whole claimed population -- never one per row");
  assert.deepEqual(readsRowsByLabel(calls[0]), { label: "in-progress", state: "OPEN" });
  assert.match(calls[0].join(" "), /comments\(first:\d+\)\{nodes\{id body createdAt author\{login\}\}\}/, "and it asks for the comments, which is the whole point of the read");
  assert.equal(rows?.length, 1);
  assert.deepEqual(rows?.[0].comments, [CLAIM_RECORD], "the comments come back as the array the comparisons read, not as a `{ nodes }` connection");
  assert.equal(readClaimedRowComments(() => { throw new Error("HTTP 403"); }), null,
    "#1286's rule: a refused read is `null` and never `[]` -- a refusal that reads as an empty page "
    + "reports every claimed row as unamended");
});

test("#2110: main pays for it only when something is actually claimed", () => {
  const gate = workGateSource();
  assert.equal(gate.match(/(?<!`)readClaimedRowComments\(run\)/g)?.length, 1,
    "exactly one call site, and it is inside the condition below -- a second is a second price");
  assert.match(gate, /const held = openRows\.some\(\(r\) => labelsOf\(r\)\.includes\(CLAIM_LABEL\)\);\s*\n\s*return held \? readClaimedRowComments\(run\) : null;/,
    "the condition is answered from rows already in hand, so asking it costs no call of its own");
  assert.equal(GH_READS.unconditional.length, 14,
    "#2110 adds no UNCONDITIONAL read -- the comment page is conditional on a claim existing");
});

/**
 * #2003: A DEAD POOL AND A QUIET QUEUE LOOKED IDENTICAL FROM THE JOURNAL.
 *
 * Measured 2026-09-22. `a11ign-ai-workers` reached `used 5000, remaining 0`, and from 20:28:15Z every tick
 * logged the same four lines and woke nobody. The refusal was correct and loud, and still left the only
 * three facts a reader needs unstated: WHICH account, WHICH pool, and WHEN it comes back. `328832207` is a
 * user ID, not a login, and the answer to "for how long" -- 52 minutes -- was in the headers of the call
 * that had just failed.
 *
 * WHY A FIXTURE AND NOT A LIVE CALL: the probe has to be exercised on a DEAD pool, which is the one state
 * a test cannot create. So the fake `run` reproduces what `execFileSync` does when `gh` exits non-zero --
 * it THROWS with the response on `error.stdout` -- because that is the property the whole reading rests on,
 * and a fake that returned the response normally would pass while the real refusal path returned null.
 */
const DEAD_GRAPHQL = [
  "HTTP/2.0 200 OK",
  "X-Ratelimit-Limit: 5000",
  "X-Ratelimit-Remaining: 0",
  "X-Ratelimit-Reset: 1790127611",
  "X-Ratelimit-Resource: graphql",
  "X-Ratelimit-Used: 5000",
  "",
  '{"errors":[{"type":"RATE_LIMITED","message":"API rate limit exceeded for user ID 328832207."}]}',
].join("\r\n");

const LIVE_GRAPHQL = [
  "HTTP/2.0 200 OK",
  "X-Ratelimit-Limit: 5000",
  "X-Ratelimit-Remaining: 3340",
  "X-Ratelimit-Reset: 1790119231",
  "X-Ratelimit-Resource: graphql",
  "X-Ratelimit-Used: 1660",
  "",
  '{"data":{"viewer":{"login":"a11ign-ai-workers"}}}',
].join("\r\n");

/** A `gh` that fails the way `execFileSync` fails: non-zero, with the response still on `stdout`. */
const refusedWith = (stdout: string) => () => {
  throw Object.assign(new Error("gh exited 1"), { status: 1, stdout });
};

/**
 * Records every `gh` invocation, so "how many calls did that cost" is counted rather than reasoned about.
 * @param reply the answer a `gh` invocation gets, from its arguments
 */
function recordingRun(reply: (args: string[]) => string) {
  const calls: string[][] = [];
  return {
    calls,
    run: (args: string[]) => { calls.push(args); return reply(args); },
  };
}

/**
 * The identity every test passes that is not about identity, so no test depends on the account this host has installed.
 */
const UNASKED_IDENTITY = { login: null, source: "test: identity not exercised by this fixture" };

/** A stand-in for what `HERDR_WORKSPACE_ID` routing to the workers config would have declared. */
const DECLARED_WORKERS_IDENTITY = { login: "a11ign-ai-workers", source: "test: declared via HERDR_WORKSPACE_ID" };

test("#2003/#1984: a refusal on a DEAD pool names the DECLARED account beside the user ID, for ONE call", () => {
  const { calls, run } = recordingRun(refusedWith(DEAD_GRAPHQL));
  const report = cannotAskReport({ run, identity: DECLARED_WORKERS_IDENTITY });

  assert.match(report, /CANNOT ASK: neither the pull-request list nor the Ready rows could be read/,
    "the original refusal is unchanged -- this row adds facts to it, it does not replace it");
  assert.match(report, /pool graphql/, "WHICH pool -- core and graphql die separately and reset separately");
  assert.match(report, /resets at 2026-09-23T01:40:11\.000Z/,
    "an ABSOLUTE reset: a reader arriving an hour later cannot use minutes counted when the line was written");
  assert.match(report, /0 remaining of 5000/);
  assert.match(report, /THE POOL IS EXHAUSTED/, "the verdict is stated, not left to be inferred from a 0");

  assert.equal(calls.length, 1,
    "AT MOST ONE extra request on the refusal path -- #2003 done-when 2, and the dead pool is the case "
    + "that tests it, because it is the one where a second call would buy something");
  assert.match(report, /account a11ign-ai-workers \(user ID 328832207\)/,
    "the declared login beside the user ID the refusing response actually carried -- neither replaces the other");
  assert.ok(!/account 328832207/.test(report),
    "a user ID must never be printed as though it were the account name -- that is the journal line this "
    + "row was filed to replace");
});

test("#1984: a dead pool with NO declared identity either still degrades to UNREADABLE, never a guess", () => {
  const { run } = recordingRun(refusedWith(DEAD_GRAPHQL));
  const report = cannotAskReport({ run, identity: UNASKED_IDENTITY });
  assert.match(report, /account UNREADABLE \(user ID 328832207\)/,
    "with no declared identity to fall back on, the prior degradation is exactly what must still print");
});

test("#2003: a LIVE pool costs ONE probe and says the pool is not the cause -- the positive control", () => {
  const { calls, run } = recordingRun(() => LIVE_GRAPHQL);
  const report = cannotAskReport({ run, identity: UNASKED_IDENTITY });

  assert.match(report, /account a11ign-ai-workers/);
  assert.match(report, /1660 used, 3340 remaining of 5000/);
  assert.match(report, /THE POOL IS NOT THE CAUSE/,
    "budget left means the reads were refused by something else, and saying so is the point of the line");
  assert.ok(!report.includes("EXHAUSTED"), "a healthy pool must never be reported as exhausted");
  assert.ok(!report.includes("UNREADABLE"),
    "a live probe answers all three facts from its own body and headers -- nothing is degraded here");
  assert.equal(calls.length, 1, "one probe, the same one the dead-pool case pays -- #2003's done-when 2");
});

test("#1984: a LIVE pool's own login wins over a declared identity, not the other way round", () => {
  const { run } = recordingRun(() => LIVE_GRAPHQL);
  const report = cannotAskReport({ run, identity: { login: "a-declared-account-that-must-not-appear",
    source: "test: precedence check" } });
  assert.match(report, /account a11ign-ai-workers/, "the response's own login still wins");
  assert.ok(!report.includes("a-declared-account-that-must-not-appear"),
    "a declared identity is a fallback for when the response names none, never an override of one it did");
});

test("#2003: an unreadable probe reports UNREADABLE and never invents a pool", () => {
  const noResponse = cannotAskReport({ run: () => "", identity: UNASKED_IDENTITY });
  assert.match(noResponse, /account UNREADABLE/);
  assert.match(noResponse, /pool UNREADABLE/);
  assert.match(noResponse, /CANNOT say whether the pool is exhausted or something else refused/);
  assert.ok(!/\bremaining\b/.test(noResponse.replace("pool UNREADABLE", "")),
    "no count may be printed for a pool that was never read");

  const garbled = cannotAskReport({
    run: () => "HTTP/2.0 200 OK\r\nX-Ratelimit-Resource: graphql\r\n\r\n{}", identity: UNASKED_IDENTITY,
  });
  assert.match(garbled, /pool UNREADABLE/,
    "a resource name with no counts is not a pool reading -- remaining and limit are what make it one");

  const reworded = cannotAskReport({
    run: refusedWith(DEAD_GRAPHQL.replace("for user ID 328832207",
      "for this installation; try again in 3600 seconds")),
    identity: UNASKED_IDENTITY,
  });
  assert.match(reworded, /account UNREADABLE(?! \()/,
    "no user ID in the message means no user ID in the line, and the pool facts still stand");
  assert.ok(!reworded.includes("3600"),
    "the ID is read off the `user ID` anchor, not off whatever integer the message happens to contain");
  assert.match(reworded, /THE POOL IS EXHAUSTED/,
    "POSITIVE CONTROL: the account degrading must not take the reset and the verdict down with it");
});

test("#2003: the pool reading has ONE definition, and the gate pays for it only when refusing", () => {
  const gate = workGateSource();

  assert.equal(gate.match(/poolDiagnosis\(/g)?.length, 1,
    "poolDiagnosis is called once, inside cannotAskReport -- a second call site is a second price");
  const exitAt = gate.indexOf("export function cannotAskExit(");
  const exitBody = gate.slice(exitAt, gate.indexOf("\n}\n", exitAt));
  const readAt = exitBody.indexOf("if (prs !== null || readyRows !== null) return null;");
  assert.ok(readAt > 0 && exitBody.indexOf("cannotAskReport({ run, identity: identity() })") > readAt,
    "the report is built after the early return for a read tick; anywhere else and every healthy tick pays for it. "
    + "#1984: identity is read here too, at zero extra gh calls -- a local file read, not a network one");
  assert.ok(gate.includes("cannotAskExit({ prs, readyRows, identity: () => declaredGhAccount() })"),
    "and `main` passes identity lazily, so a read tick never reads it");
  assert.equal(gate.match(/(?<!function )cannotAskReport\(\{/g)?.length, 1,
    "exactly one call site, and it is the one inside the refusal branch asserted above");

  assert.equal(GH_READS.unconditional.length, 14,
    "#2003 must not add an unconditional read -- the refusal path is where the extra call lives");

  const src = fileURLToPath(new URL("../", import.meta.url));
  const definers = readdirSync(src)
    .filter((f: string) => f.endsWith(".ts"))
    .filter((f: string) => readFileSync(join(src, f), "utf8").includes("X-Ratelimit-Remaining"));
  assert.deepEqual(definers, ["api-pool.ts"],
    `only the leaf module may know how to read a pool; found ${definers.join(", ")}`);
});

/**
 * A ready row that carries an `answer:` label, so no path offers it to a session while its answer is owed.
 * @param n the row's issue number
 * @param session the session the `answer:` label names as owing the answer
 * @param extra further label names to add to the row
 */
const answerRow = (n: number, session: string, extra: string[] = []) =>
  ({ number: n, labels: [{ name: "ready" }, { name: `${ANSWER_PREFIX}${session}` },
    ...extra.map((e) => ({ name: e }))] });

test("#2005: a READY row carrying answer:<session> is SHELVED, and the shelf line names who owes it", () => {
  const { offerable, blocked } = partitionUnclaimed([answerRow(2002, "ceo")], []);
  assert.deepEqual(offerable, [], "one turn from claiming a row whose point was that it must not run yet");
  assert.equal(blocked.length, 1, "shelved, never silently dropped -- a row that vanishes is the defect");
  assert.match(blocked[0].reason, /waiting on ceo to answer .*clears itself/,
    "the line must NAME the session: unlike a date, this condition is cleared by a person, so a reason "
    + "that only says 'waiting' is the referent-less claim #1768 spent a row getting away from");
  assert.equal(blocked[0].number, 2002);
});

test("#2005 done-when 3: removing the label restores the row, with no other action", () => {
  const held = answerRow(2002, "ceo");
  const answered = { number: 2002, labels: [{ name: "ready" }] };
  assert.deepEqual(partitionUnclaimed([held], []).offerable, []);
  assert.deepEqual(partitionUnclaimed([answered], []).offerable.map((r: { number: number }) => r.number),
    [2002], "the ONLY change is the label, so nothing else can be what restored it");
  assert.deepEqual(partitionUnclaimed([answered], []).blocked, []);

  const withLabel = decide({ prs: [], readyRows: [held] });
  assert.deepEqual(withLabel.filter((o: { cause: string }) => o.cause === "ready-row-unclaimed"), []);
  const without = decide({ prs: [], readyRows: [answered] });
  assert.deepEqual(without.filter((o: { cause: string }) => o.cause === "ready-row-unclaimed")
    .map((o: { subject: string }) => o.subject), ["row-2002"],
    "and the positive control: with the question answered, the row is offered exactly as before");
});

test("#2005 done-when 4: the answer-owed wake is UNCHANGED -- this holds the row, it does not quieten "
  + "the question", () => {
  const held = answerRow(2002, "ceo");
  assert.deepEqual(withAnswerLabel([held]).map((r: { number: number }) => r.number), [2002]);
  assert.deepEqual([...answersOwed([held]).keys()], ["ceo"]);
  const orders = answerOrders([held]);
  assert.equal(orders.length, 1, "still exactly one order, at the session that owes the answer");
  assert.deepEqual([orders[0].session, orders[0].cause, orders[0].causeKey], ["ceo", "answer-owed", "ceo/answer-owed/row-2002"]);
});

test("#2005: the OFFER path and the PROMOTION path now answer from one reader, so they cannot disagree", () => {
  const row = { number: 2002, labels: [{ name: "backlog" }, { name: `${ANSWER_PREFIX}ceo` }] };
  const promotable = readPromotableRows(() => connectionOf([row]));
  assert.deepEqual(promotable, [], "not promotable -- done-when 1");
  assert.deepEqual(partitionUnclaimed([{ ...row, labels: [{ name: "ready" }, { name: `${ANSWER_PREFIX}ceo` }] }],
    []).offerable, [], "and not offerable -- done-when 2, from the same predicate");

  const gate = workGateSource();
  const body = /export function readPromotableRows\([\s\S]*?\n\}/.exec(gate)?.[0] ?? "";
  assert.ok(body.length > 0, "readPromotableRows must still be found, or this guard reads nothing");
  assert.ok(!/withAnswerLabel|ANSWER_PREFIX/.test(body),
    "it must ask `waitingOn` and nothing else; a prefix read of its own is the drift that caused #2005");
});

test("#2005's open-check: a row HELD BY the session that owes the answer leaves before the question is "
  + "asked, so nothing had to express 'not offered to anyone but the holder'", () => {
  const heldByOwner = { number: 1948, labels: [{ name: "ready" }, { name: "in-progress" },
    { name: "session:worker-tooling" }, { name: `${ANSWER_PREFIX}worker-tooling` }] };
  const { offerable, blocked } = partitionUnclaimed([heldByOwner], []);
  assert.deepEqual(offerable, [], "a claimed row is offered to nobody, which is stronger than the rule "
    + "the open-check proposed");
  assert.deepEqual(blocked, [], "and it is not SHELVED either -- it is being worked, not waiting");
});

test("#2005: waitingBreakdown groups answers by session, and no group is reported with an absent referent", () => {
  const rows = [answerRow(2002, "ceo"), answerRow(1889, "ceo"), answerRow(1878, "orchestrator"),
    { number: 7, blockedBy: { nodes: [{ number: 1772, state: "OPEN" }] } },
    { number: 8, body: "Not-before: 2099-01-01" }, { number: 9 }];
  const breakdown = waitingBreakdown(rows, "2026-09-23");
  assert.deepEqual(breakdown.answers,
    [{ session: "ceo", numbers: [2002, 1889] }, { session: "orchestrator", numbers: [1878] }],
    "grouped by session and sorted by it, for the reason dates are grouped by date: '3 rows are waiting "
    + "on ceo' is the fact a reader acts on");
  assert.deepEqual(breakdown.blocked, [{ number: 7, on: [1772] }],
    "an answer-waiting row must NOT land in the row-blocker group with an absent `on`");
  assert.equal(breakdown.total, 5, "three answers, one blocker, one date -- and #9 is not waiting");
  assert.equal(openRowState(rows, "2026-09-23")?.reachable, 1,
    "only #9 could move; counting three parked rows as reachable is the switch crying wolf in reverse");
});

test("#2005: the org-stalled prompt NAMES the session, because that group is the one a reader clears", () => {
  const waiting = waitingBreakdown([answerRow(2002, "ceo"), answerRow(1889, "ceo")], "2026-09-23");
  const order = stalledOrder({ orders: [], openRows: 1, waiting });
  assert.ok(order !== null, "one reachable row and no orders is still a stall");
  assert.match(order.prompt, /2 on a session's answer: 2 waiting on ceo to answer \(#2002 #1889\)/);
  assert.match(order.prompt, /REMOVING THE LABEL IS THE ACT OF ANSWERING/);
});

/**
 * #2031: A READY ROW WHOSE WORK IS ALREADY PUSHED WAS STILL OFFERED AS A FRESH START.
 *
 * #2014 bought the interception at CLAIM time, and it says nothing to anyone who never attempts a claim
 * -- the work gate, which is what actually offers rows to the org, was one of those readers. Measured
 * 2026-09-22 on #2000: `agent/worktree-prune-unit-2000` was pushed at 21:02:36Z; the row read `ready`,
 * no `session:`, no `in-progress`, until 21:22Z; `gh pr list --head <branch> --state all` returned `[]`
 * for that whole window. The gate offered #2000 as `ready-row-unclaimed` throughout, because `ready`
 * with no `session:` label was the ENTIRE question it asked, and a second session was routed into the
 * same three Region paths at 21:06Z.
 *
 * THE CAUSE OF THE STALENESS IS WHY THE DETECTION MUST NOT SPEND THE POOL. Opening the pull request is
 * the act that makes a row look claimed, and that act spends GraphQL: #1996's PR was never opened
 * because the shared 5,000-point pool was exhausted until 21:20:11Z. So the board goes stale precisely
 * when the pool is gone, and a detector that spent the pool would be blind in the same outage that
 * produces the defect. `git ls-remote --heads origin` spends none, and the test below pins the BINARY
 * the seam spawns rather than trusting the comment.
 */
const BRANCH_2000 = "agent/worktree-prune-unit-2000";
const SHA_2000 = "1f4e9c7a3b5d8e2016243c5f7a9b0d1e2f3a4b5c";
const LISTING = `${SHA_2000}\trefs/heads/${BRANCH_2000}\n`
  + `9999999999999999999999999999999999999999\trefs/heads/main\n`;
/**
 * A Ready row as `readReadyRows` returns it: `ready`, no `session:`, no `in-progress`.
 * @param n the row's issue number
 * @param extra fields added to the row, such as its `body`
 */
const readyRow = (n: number, extra: Record<string, unknown> = {}) =>
  ({ number: n, title: `row ${n}`, labels: [{ name: "ready" }], ...extra });
/** A body stating all three template sections (#2791): a row with a `body` and any of them missing is not stock. */
const COMPLETE_BODY = "## Region\n\nx.mjs\n\n## Acceptance\n\nnpm test\n\n## Open-check\n\nfalse today\n";

test("#2031: a Ready row whose branch is on origin gets its own cause, and is no longer offered fresh", () => {
  const rows = [readyRow(2000), readyRow(2001)];
  const branches = [{ branch: BRANCH_2000, head: SHA_2000, row: 2000 }];
  const orders = decide({ prs: [], readyRows: rows, rowBranches: branches });
  const mine = orders.filter((o) => o.cause === "row-branch-unshipped");
  assert.equal(mine.length, 1, "one order, for the one row origin holds a branch for");
  assert.equal(mine[0].subject, "row-2000");
  assert.ok(mine[0].prompt.includes(`git log --oneline origin/main..origin/${BRANCH_2000}`),
    "the cause NAMES the branch in the history command -- done-when 1");
  assert.ok(mine[0].prompt.includes(`git diff origin/main...origin/${BRANCH_2000}`),
    "and in the diff command: both are pasteable, and both spend no API pool");
  assert.ok(mine[0].prompt.includes(SHA_2000.slice(0, 12)),
    "and its head sha, so the reader can tell which push this is about");
  assert.deepEqual(orders.filter((o) => o.cause === "ready-row-unclaimed").map((o) => o.subject),
    ["row-2001"], "#2000 is withheld and #2001 is not");
  assert.ok(CAUSES.includes("row-branch-unshipped"),
    "it must be in CAUSES or worker-profile refuses it at run time");
});

test("#3010: a branch an OPEN PR is on gets the order that names the PR and --adopt, not 'open its pull request'", () => {
  const rows = [readyRow(2000)];
  const branches = [{ branch: BRANCH_2000, head: SHA_2000, row: 2000 }];
  const pr = { number: 2987, headRefName: BRANCH_2000, labels: [{ name: "session:worker-2000" }] };
  const orders = decide({ prs: [pr], readyRows: rows, rowBranches: branches });
  const mine = orders.filter((o) => o.cause === "row-branch-unshipped");
  assert.equal(mine.length, 1, "still ONE order: the row is not silently dropped");
  assert.ok(!/open its pull request/.test(mine[0].prompt), "the plain #2031 advice is wrong when a PR is open");
  assert.ok(!/delete the branch on `origin`/.test(mine[0].prompt), "and so is the exit that would close the PR");
  assert.ok(mine[0].prompt.includes("OPEN pull request #2987"), "it names the PR");
  assert.ok(mine[0].prompt.includes(`--branch=${BRANCH_2000}`) && mine[0].prompt.includes("--adopt=worker-2000"),
    "it names --adopt, the one route that resumes the tree, with the holder off the PR's session label");
  assert.notEqual(mine[0].causeKey, rowBranchOrders(rows, branches)[0].causeKey,
    "the PR is in the key, so an order already spent for the bare branch does not suppress this one");
});

test("#3010: POSITIVE CONTROL -- a branch with NO open PR (or one on another branch) still gets #2031's order unchanged", () => {
  const rows = [readyRow(2000)];
  const branches = [{ branch: BRANCH_2000, head: SHA_2000, row: 2000 }];
  const elsewhere = { number: 7, headRefName: "agent/other-1", labels: [] };
  for (const prs of [[], [elsewhere]]) {
    const [order] = rowBranchOrders(rows, branches, prs);
    assert.ok(/open its pull request/.test(order.prompt), "the three exits are still named");
    assert.ok(!order.prompt.includes("--adopt"), "and --adopt is not");
    assert.equal(order.causeKey, rowBranchOrders(rows, branches)[0].causeKey, "the key is #2031's");
  }
});

test("#2031: the withheld row is SHELVED with its reason, never silently dropped", () => {
  const { offerable, blocked } = partitionUnclaimed([readyRow(2000), readyRow(2001)], [],
    { rowBranches: [{ branch: BRANCH_2000, head: SHA_2000, row: 2000 }] });
  assert.deepEqual(offerable.map((r: { number: number }) => r.number), [2001]);
  assert.equal(blocked.length, 1, "a row that vanishes silently is the failure `blocked` already is");
  assert.ok(blocked[0].reason.includes(BRANCH_2000), "the `SHELVED row #N:` line names the branch");
  assert.ok(/NOT a claim that the work is finished/.test(blocked[0].reason),
    "it states existence and concludes nothing");
});

test("#2031: the detection makes NO `gh` call -- the pool is gone in the outage it exists for", () => {
  const calls: [string, string[]][] = [];
  const found = readRowBranches((cmd: string, args: string[]) => {
    calls.push([cmd, args]);
    return LISTING;
  });
  assert.deepEqual(calls, [["git", ["-C", HOME_CHECKOUT, "ls-remote", "--heads", "origin"]]],
    "one local git call, and `gh` is never spawned -- a detector that spent GraphQL would be blind in "
    + "the exhausted-pool outage that produces the staleness it detects");
  assert.deepEqual(found, [{ branch: BRANCH_2000, head: SHA_2000, row: 2000 }],
    "`main` is not a row branch: the trailing `-<digits>` is the whole match");
  assert.equal(GH_READS.unconditional.length, 14, "#2031 adds NO gh read -- it is a local git call");
  assert.ok(GIT_READS.unconditional.some((r: string) => r.includes("ls-remote")),
    "and the free read is COUNTED rather than left out because it is free -- `GH_READS`'s own header "
    + "records what happened last time a read went unwritten-down");
});

test("#3091: the row-branch scan asks the PROJECT's origin, so a branch only the tool repository holds shelves nothing", () => {
  const seen: string[][] = [];
  const projectOrigin = (_cmd: string, args: string[]) => {
    seen.push(args);
    return args[0] === "-C" && args[1] === HOME_CHECKOUT ? LISTING : `${SHA_2000.replace(/./g, "f")}\trefs/heads/agent/tool-only-3064\n`;
  };
  assert.deepEqual(readRowBranches(projectOrigin),
    [{ branch: BRANCH_2000, head: SHA_2000, row: 2000 }],
    "positive control: a branch on the PROJECT's origin is still listed");
  assert.deepEqual(seen[0].slice(0, 2), ["-C", HOME_CHECKOUT], "git is pointed at the project checkout before it asks");
  const toolOnly = readRowBranches((_cmd: string, args: string[]) => (args[0] === "-C" ? "" : `${SHA_2000}\trefs/heads/agent/tool-only-3064\n`));
  assert.deepEqual(toolOnly, [], "a branch only the tool repository holds is not the project's, so nothing is shelved");
});

test("#3091: the worktree-stamp read has the same defect and the same remedy -- the tool's `worktree list` names the tool's trees", () => {
  const asked: string[][] = [];
  readWorktreeStamps((_cmd: string, args: string[]) => { asked.push(args); return ""; });
  assert.deepEqual(asked, [["-C", HOME_CHECKOUT, "worktree", "list", "--porcelain"]]);
});

test("#2031: a refused listing is `null`, and the gate then behaves exactly as it did before", () => {
  assert.equal(readRowBranches(() => { throw new Error("fatal: could not read from remote repository"); }),
    null, "a refused read is `null`, never an empty listing");
  const rows = [readyRow(2000)];
  for (const rowBranches of [null, undefined]) {
    assert.deepEqual(decide({ prs: [], readyRows: rows, rowBranches }).map((o) => o.cause),
      ["ready-row-unclaimed"],
      "not asked and refused are the same thing here: no cause invented, and no row withheld");
  }
  assert.deepEqual(rowBranchOrders(rows, null), [], "and the emitter says nothing on its own");
});

test("#2031: a CLAIMED row is not this cause's business -- `claimed-row-amended` speaks to a holder", () => {
  const branches = [{ branch: BRANCH_2000, head: SHA_2000, row: 2000 }];
  const claimed = readyRow(2000, { labels: [{ name: "ready" }, { name: "in-progress" },
    { name: "session:worker-capture" }] });
  assert.deepEqual(rowBranchOrders([claimed], branches), [],
    "a row somebody holds is not offered as a fresh start either, so there is nothing to withhold");
  const sessionOnly = readyRow(2000, { labels: [{ name: "ready" }, { name: "session:worker-capture" }] });
  assert.deepEqual(rowBranchOrders([sessionOnly], branches), [],
    "`session:` is the label the done-when names, and it holds on its own");
});

test("#2031: the order is keyed on the SHA, so a push is a new question and a re-read is not", () => {
  const rows = [readyRow(2000)];
  const at = (head: string) => rowBranchOrders(rows, [{ branch: BRANCH_2000, head, row: 2000 }])[0];
  const first = at(SHA_2000);
  assert.equal(first.causeKey, at(SHA_2000).causeKey,
    "an unchanged branch mints the identical key on every tick and the wake ledger drops it -- this is "
    + "a JUDGMENT cause, and 'abandoned, leave it' is an answer that does not change the state");
  assert.notEqual(first.causeKey, at("0".repeat(40)).causeKey,
    "a PUSH to that branch is a different fact and must reach the owner");
  assert.ok(first.causeKey.includes(SHA_2000), "the sha is IN the key, not merely in the prompt");
});

test("#2031: it routes to the lane owner, else `product-manager` -- never to the engineer pool", () => {
  const branches = [{ branch: BRANCH_2000, head: SHA_2000, row: 2000 }];
  assert.equal(rowBranchOrders([readyRow(2000)], branches)[0].session, "product-manager");
  const laned = readyRow(2000, { labels: [{ name: "ready" }, { name: "lane:ceo" }] });
  assert.equal(rowBranchOrders([laned], branches)[0].session, "ceo",
    "a laned row's owner is the one who can act on it");
});

test("#2031: a branch whose trailing number is a COINCIDENCE is named as one, not asserted as work", () => {
  const order = rowBranchOrders([readyRow(2000)],
    [{ branch: "release-v1-2000", head: SHA_2000, row: 2000 }])[0];
  assert.ok(order.prompt.includes("NOT a claim that the work is finished"),
    "it must never assert the row is done -- #2031's own 'what this will NOT fix'");
  for (const exit of ["FINISHED", "ABANDONED", "COINCIDENCE"]) {
    assert.ok(order.prompt.includes(exit),
      `all three exits are offered and none is chosen -- the gate cannot tell them apart (${exit})`);
  }
});

/**
 * #2174: THE HOST GOES STALE ON A MERGE AND NOTHING IN THIS ORG FINDS OUT.
 *
 * The shipped units are COPIES, so a merge touching `packages/agent-org/host/` changes the tree and
 * leaves the host as it was. Measured three times in 24 hours; the third had a consequence -- #2144
 * (#1998) merged at 14:04:06Z changing the board unit's `ExecStart`, and eight hours later the service
 * manager still loaded the pre-#1998 program, due to dispatch the 06:10Z board edition from the 31 lines
 * of untracked bash whose whole removal was that PR's deliverable (#2173).
 *
 * THE POSITIVE CONTROL FOR EVERY EMPTINESS ASSERTION BELOW is the first test here -- the same reader over
 * a populated drift list, asserted to produce an order that NAMES the unit. Delete it and the silence
 * tests all pass against a `hostDriftOrders` that returns `[]` for every input, which is the shape this
 * repository keeps re-finding.
 */
const DRIFT_STALE = { unit: "a11ign-board-report.service", problem: "STALE",
  detail: "the installed copy differs from the one in the repository." };
const DRIFT_MISSING = { unit: "a11ign-work-tick.service", problem: "PROGRAM MISSING",
  missingProgram: "/home/agent/repos/a11y-witness/packages/agent-org/src/work-tick.ts",
  detail: "the program it starts is not there." };

test("#2174 POSITIVE CONTROL: a host with drift produces an order that NAMES the unit and its problem", () => {
  const orders = hostDriftOrders([DRIFT_STALE]);
  assert.equal(orders.length, 1, "one order for the whole drift set, not one per finding");
  const [order] = orders;
  assert.equal(order.cause, "host-units-stale");
  assert.ok(order.session, "it is addressed to a session -- an order nobody is named on wakes nobody");
  for (const [pattern, why] of [
    [/a11ign-board-report\.service/, "the prompt names the drifting unit"],
    [/STALE/, "and its problem"],
    [/the installed copy differs/, "and the detail, so nothing has to be re-read"],
  ] as const) assert.match(order.prompt, pattern, why);
});

test("#2174: a CLEAN host produces no order", () => {
  assert.deepEqual(hostDriftOrders([]), [],
    "an empty finding list is a host that is correct, and waking somebody to say so is the burn "
    + "`work-gate.ts` exists to remove");
});

test("#2174: an UNASKABLE machine produces no order either -- a different claim, asserted apart", () => {
  assert.deepEqual(hostDriftOrders(null), [],
    "`null` is a read that was refused or threw: it must never wake anyone, and must never be read as "
    + "a clean host either");
  assert.deepEqual(hostDriftOrders(undefined), [], "omitted is the same claim as null");
  assert.deepEqual(hostDriftOrders([]), [], "and so does a machine that is simply not an agent host");
});

test("#2174: the causeKey is keyed on the DRIFT SET -- stable while it persists, new when it changes", () => {
  const once = hostDriftOrders([DRIFT_STALE])[0].causeKey;
  assert.equal(hostDriftOrders([DRIFT_STALE])[0].causeKey, once,
    "a host stale in the same way on the next tick mints the identical key and the ledger drops it");
  assert.notEqual(hostDriftOrders([DRIFT_STALE, DRIFT_MISSING])[0].causeKey, once,
    "a second drifting unit is a second question and must reach the owner");
  assert.equal(hostDriftOrders([DRIFT_MISSING, DRIFT_STALE])[0].causeKey,
    hostDriftOrders([DRIFT_STALE, DRIFT_MISSING])[0].causeKey,
    "sorted: the reader's order is not a new question");
  assert.notEqual(hostDriftOrders([{ ...DRIFT_STALE, problem: "NOT INSTALLED" }])[0].causeKey, once,
    "the same unit with a different problem is a different state and must not be deduped away");
});

test("#2174: it is an ACTION cause -- in CAUSES, NOT in JUDGMENT_CAUSES, and routed by worker-profile", () => {
  assert.ok(CAUSES.includes("host-units-stale"),
    "it must be in CAUSES or worker-profile refuses it at run time");
  assert.ok(!JUDGMENT_CAUSES.includes("host-units-stale"),
    "a judgment cause is never re-offered; a stale host must be");
  assert.ok(!START_CAUSES.includes("host-units-stale"),
    "FINISH: the tick that emits this is itself one of the units that can go stale, and a drain window "
    + "ends in a force-push to the very checkout a unit's WorkingDirectory names");
});

test("#2174: decide() routes it, and only when it is handed drift", () => {
  const withDrift = decide({ prs: [], readyRows: [], hostDrift: [DRIFT_STALE] });
  const order = withDrift.find((o) => o.cause === "host-units-stale");
  assert.ok(order, "the gate could see the host had drifted and, before this, had nobody to tell");
  assert.match(order.prompt, /a11ign-board-report\.service/);
  assert.deepEqual(decide({ prs: [], readyRows: [] }).filter((o) => o.cause === "host-units-stale"), [],
    "a caller that cannot read the host must produce no order at all");
});

test("#2174: the gate does NOT import host-units.ts -- the spawn is the fence, not a preference", () => {
  const SRC = fileURLToPath(new URL("../", import.meta.url));
  assert.ok(!importClosure(join(SRC, "work-gate.ts")).has(join(SRC, "host-units.ts")),
    "importing it drags `git log --all` into the gate's capability closure and taxes 24 unrelated test "
    + "files with `History: full`; the gate runs `host-units.ts --json` as a child process instead");
  assert.ok([...importClosure(join(SRC, "host-units.ts"))].some((file) => file.startsWith(join(SRC, "acceptance-commands"))),
    "the same walker DOES find host-units.ts's own edges (into acceptance-commands, which it was split into)");
});

/**
 * The test files charged with a `history` requirement, as a ratchet against the base the change merges into (#3232).
 * A file this change adds is declared below with its reason, so two changes that each add one are each judged against their own base.
 */
const DECLARED_HISTORY_POPULATION: Declaration[] = [
  { name: "home-checkout-refusal.test.ts", reason: "#3039: imports `host-units.ts` for `hostUnitDrift` and `hostUnitsInstall`, the same edge `host-units.test.ts` has" },
  { name: "host-install-atomaut-launcher.test.ts", reason: "#3532: imports `host-units.ts` for the owned list, the installer and `hostUnitDrift`, the same edge `host-units.test.ts` has; its pull request declares `History: full`" },
  { name: "host-project-paths.test.ts", reason: "#2620: imports `host-units.ts` for the rendered unit texts, the same edge `host-units.test.ts` has; its pull request declares `History: full` (#497)" },
  { name: "gh-wrapper-guard.test.ts", reason: "A11-84: imports `host-units.ts` for the one writer of the routing wrapper, the detector and the start-up check, the same edge `host-units.test.ts` has" },
  { name: "host-tool-install.test.ts", reason: "#2793: imports `host-units.ts` for the rendered `work-tick` unit, the same edge; its pull request declares `History: full`" },
  { name: "host-units-event-receiver.test.ts", reason: "#980: imports `host-units.ts` for `shippedUnits` and the installer, the same edge `host-units.test.ts` has; its pull request declares `History: full`" },
  { name: "host-units.test.ts", reason: "tests `host-units.ts`, which calls `git log --all`: the edge every other entry here shares" },
  { name: "persistent-seat-running.test.ts", reason: "#3539: imports `host-units.ts` for `persistentSeatDrift` and the report, the same edge `host-units.test.ts` has; its pull request declares `History: full`" },
  { name: "reviewer-door-install.test.ts", reason: "#3316: imports `host-units.ts` for `hostUnitDrift` and the door install, the same edge `host-units.test.ts` has; its pull request declares `History: full`" },
  { name: "shadow-window-arm.test.ts", reason: "#2867: imports `host-units.ts` for the rendered shadow-window unit texts and the installer, the same edge; declares `History: full`" },
  { name: "work-gate-a11ign-readers.test.ts", reason: "#1602: imports `host-units.ts` for `shippedUnits` (#1941's units test), the same edge `host-units.test.ts` has; its pull request declares `History: full`" },
  { name: "work-gate.test.ts", reason: "this very file: it spawns the gate and reads commit history" },
  { name: "work-tick-crash-exit.test.ts", reason: "#3038: imports `host-units.ts` for the rendered `work-tick` unit's ExecStart, the same edge `host-tool-install.test.ts` has" },
];

/**
 * The `*.test.ts` files of `packagingDir` whose import closure derives a `history` requirement.
 * One memo is shared across the scan, because entries walk mostly the same modules.
 * @param packagingDir the directory to scan
 * @param options the scan's options
 * @param options.memo the closure memo shared across the scan
 * @param options.carried the answer for an entry without walking it
 */
function historyChargedTests(packagingDir: string, { memo = createClosureMemo(), carried = () => undefined }: {
  memo?: ReturnType<typeof createClosureMemo>, carried?: (file: string) => boolean | undefined } = {}): string[] {
  return readdirSync(packagingDir).filter((file) => file.endsWith(".test.ts"))
    .filter((file) => {
      const known = carried(file);
      if (known !== undefined) return known;
      try {
        return deriveClosureRequirements(join(packagingDir, file), memo)
          .some((r: { requirement: string }) => r.requirement === "history");
      } catch { return false; }
    }).sort();
}

/**
 * The entries of the live tree whose answer the base shares, because the base walk would read the same bytes for them.
 * @param options the live tree's scan state
 * @param options.liveDir the live directory
 * @param options.current the entries of the live tree
 * @param options.memo the closure memo shared across the scan
 * @param options.touched the repository-relative paths this change touched, or null
 */
function carriedFromLiveTree({ liveDir, current, memo, touched }: {
  liveDir: string, current: string[], memo: ReturnType<typeof createClosureMemo>, touched: Set<string> | null }): (file: string) => boolean | undefined {
  if (touched === null) return () => undefined;
  const touchedHere = new Set([...touched].map((path) => join(TOOL_ROOT, path)));
  return (file) => {
    const visited = memo.visited.get(join(liveDir, file));
    return visited !== undefined && ![...visited].some((read) => touchedHere.has(read)) ? current.includes(file) : undefined;
  };
}

test("#2174: no test file joins the history-requirement population without a declaration", () => {
  const liveDir = fileURLToPath(new URL("./", import.meta.url));
  const memo = createClosureMemo();
  const current = historyChargedTests(liveDir, { memo });
  assert.ok(current.includes("host-units.test.ts"), "a test that imports host-units is in the population, and the scan dropped it");
  const { undeclared, judged } = judgePin({
    repo: TOOL_ROOT, paths: ["src"], current, declared: DECLARED_HISTORY_POPULATION,
    scan: (root, { changed }) => historyChargedTests(join(root, "src/packaging"), {
      carried: carriedFromLiveTree({ liveDir, current, memo, touched: changed }),
    }),
  });
  assert.deepEqual(undeclared, [],
    `(judged ${judged}) adding a \`history\` reader to the gate's import closure taxes every test file that reaches it -- if a file joined `
    + "this population, check what was imported, and declare the file in DECLARED_HISTORY_POPULATION only if it genuinely needs history");
});

test("#3549: the memoised scan flags a file that joins the history population, and one it shares a module with stays clean", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "history-scan-")));
  try {
    const SHALLOW_CHECK = ["--is-shallow-repo", "sitory"].join("");
    writeFileSync(join(dir, "reader.mjs"), `export const isShallow = () => "git rev-parse ${SHALLOW_CHECK}";\n`);
    writeFileSync(join(dir, "clean.mjs"), "export const answer = () => 42;\n");
    writeFileSync(join(dir, "joiner.test.ts"), `import { isShallow } from "./reader.mjs";\nisShallow();\n`);
    writeFileSync(join(dir, "second.test.ts"), `import { isShallow } from "./reader.mjs";\nisShallow();\n`);
    writeFileSync(join(dir, "bystander.test.ts"), `import { answer } from "./clean.mjs";\nanswer();\n`);
    const memo = createClosureMemo();
    assert.deepEqual(historyChargedTests(dir, { memo }), ["joiner.test.ts", "second.test.ts"],
      "the shared memo must still charge BOTH tests that reach the reader, and not the one that does not");
    assert.deepEqual(historyChargedTests(dir), historyChargedTests(dir, { memo }), "a shared memo and a fresh one must agree");
    const carried = carriedFromLiveTree({ liveDir: dir, current: ["joiner.test.ts", "second.test.ts"], memo,
      touched: new Set([relative(TOOL_ROOT, join(dir, "reader.mjs"))]) });
    assert.equal(carried("joiner.test.ts"), undefined, "an entry that read a touched file is re-walked, not carried");
    assert.equal(carried("bystander.test.ts"), false, "an entry whose walk touched nothing changed carries its answer");
    assert.equal(carriedFromLiveTree({ liveDir: dir, current: [], memo, touched: null })("bystander.test.ts"), undefined,
      "a deletion (touched === null) carries nothing: the whole base is scanned");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#2174: work-gate.ts loads in a tree with NO node_modules, host-units edge included", () => {
  const entry = toolFile("src/work-gate.ts");
  const closure = importClosure(entry);
  assert.ok(closure.size > 10 && closure.has(toolFile("src/waiting-condition.ts")),
    `the control: the closure must really be the gate's, got ${closure.size} file(s)`);
  const root = realpathSync(tmpDir("a11y-work-gate-no-modules-"));
  cpSync(join(HOME_CHECKOUT, ".agent-org"), join(root, ".agent-org"), { recursive: true });
  cpSync(toolFile("host"), join(root, "packages/agent-org/host"), { recursive: true });
  const copy = copyToolAndProject(entry, closure, root);
  assert.ok(existsSync(join(root, "packages/agent-org/host/work-tick.service.in")) && existsSync(join(root, ".agent-org/project.json")),
    "the control: both directories really came across whole");
  assert.ok(!existsSync(join(root, "node_modules")), "the tree really has none -- the premise");
  const run = spawnSync(process.execPath, ["--input-type=module", "-e",
    `import(${JSON.stringify(pathToFileURL(copy.entry).href)})`
    + `.then(() => import(${JSON.stringify(pathToFileURL(join(dirname(copy.entry), "cause-declaration.ts")).href)})).then(m => { if (!m.CAUSES.includes('host-units-stale')) throw new Error('cause missing'); })`],
  { encoding: "utf8", cwd: root, env: { ...process.env, ...copy.env } });
  assert.equal(run.status, 0,
    `the gate must load with no node_modules anywhere above it: ${run.stderr}`);
});

test("#2174: a drift value that is not a list is 'not asked', never a crash", () => {
  for (const notAList of [{} as never, "two findings" as never, 0 as never, true as never]) {
    assert.deepEqual(hostDriftOrders(notAList), [],
      "anything this function cannot read as a finding list is a read it did not get, and it must "
      + "neither wake anyone nor throw");
  }
});

test("#2084 THE LIVE SHAPE, as #3592 changed it: a green, unheld, ready PR awaiting review is NOT product-manager's -- its reviewer is started", () => {
  const orders = decide({ prs: [{ ...ready(2198, "REVIEW_REQUIRED"), reviews: [] }], readyRows: [], required: ["gate"] });
  assert.ok(orders.length > 0, "the pull request is still ordered -- this is not a gate that went quiet");
  assert.deepEqual(orders.filter((o) => o.cause === "pr-review-blocked"), [], "and none of it is a pr-review-blocked order");
  assert.ok(orders.every((o) => o.session.startsWith("reviewer-")), "every order for it goes to its reviewer");
  assert.ok(orders.every((o) => CAUSES.includes(o.cause)), "every emitted cause is declared in CAUSES");
});

test("#2084: an APPROVED or undecided pull request wakes NOBODY -- the control on the whole cause", () => {
  for (const decision of ["APPROVED", "", null]) {
    assert.deepEqual(decide({ prs: [ready(1, decision)], readyRows: [], required: ["gate"] }), [],
      `\`reviewDecision: ${JSON.stringify(decision)}\` blocks nothing and must wake nobody`);
  }
});

test("#2084: a CHANGES_REQUESTED at head is reported, and the prompt says a push does not clear it", () => {
  const orders = decide({ prs: [ready(2049, "CHANGES_REQUESTED")], readyRows: [], required: ["gate"] });
  assert.deepEqual(orders.map((o) => o.cause), ["pr-review-blocked"]);
  assert.match(orders[0].prompt, /does NOT clear by being pushed past/);
  assert.match(orders[0].prompt, /compare the review's commit against `headRefOid`/,
    "the row's whole finding: the refusal may be at a head the author has already fixed");
});

test("#2084: a DRAFT, a RED one and a HELD one are other causes' subjects, never this one", () => {
  const drafted = { ...ready(1, "REVIEW_REQUIRED"), isDraft: true };
  assert.ok(!decide({ prs: [drafted], readyRows: [], required: ["gate"] })
    .some((o) => o.cause === "pr-review-blocked"), "a draft is the reviewer lane's, not this cause's");
  const red = { ...ready(3, "REVIEW_REQUIRED"),
    statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "FAILURE" }] };
  assert.deepEqual(decide({ prs: [red], readyRows: [], required: ["gate"] }).map((o) => o.cause),
    ["pr-checks-failing"], "a red PR needs a fix, not a reviewer");
  assert.deepEqual(reviewBlocked([ready(5, "REVIEW_REQUIRED", ["hold:ceo"])], ["gate"]), [],
    "a held pull request is not merging by decision, and this cause must not argue with one");
});

test("#2084: ONE ORDER FOR THE SET, keyed on every number AND its decision", () => {
  const orders = reviewBlockedOrders(reviewBlocked(
    [ready(2049, "CHANGES_REQUESTED"), ready(2198, "A_STATE_GITHUB_HAS_NOT_SHIPPED_YET")], ["gate"]));
  assert.equal(orders.length, 1, "one order, or a queue-wide state wakes one session per pull request");
  assert.equal(orders[0].causeKey, "product-manager/pr-review-blocked/2049:REFUSED.2198:UNRECOGNISED");
  const answered = reviewBlockedOrders(reviewBlocked(
    [ready(2049, "A_STATE_GITHUB_HAS_NOT_SHIPPED_YET"), ready(2198, "A_STATE_GITHUB_HAS_NOT_SHIPPED_YET")], ["gate"]));
  assert.notEqual(answered[0].causeKey, orders[0].causeKey,
    "the refusal became another state: a different state, so a different question");
});

test("#2084: the key carries NO head, so a rework does not re-wake product-manager every push", () => {
  const beforePush = reviewBlockedOrders(reviewBlocked([ready(7, "CHANGES_REQUESTED")], ["gate"]));
  const pushed = { ...ready(7, "CHANGES_REQUESTED"), headRefOid: "ffffffffffffffffffffffffffffffff" };
  const afterPush = reviewBlockedOrders(reviewBlocked([pushed], ["gate"]));
  assert.equal(beforePush[0].causeKey, afterPush[0].causeKey, "the head moved and the state did not");
});

/**
 * #2283: a labelled pull request in the two states the row routes. `ready()` plus a `session:` label and,
 * for a refusal, the review's own commit -- `reviews[].commit.oid`, the field `readPrs` asks for (#2365).
 * @param prNumber the pull request number
 * @param session the session its label names
 * @param decision the review decision GitHub reports
 * @param refusedAt the commit a refusal was written at, if any
 */
function labelled(prNumber: number, session: string, decision: string, refusedAt?: string) {
  const pr = ready(prNumber, decision, [`session:${session}`]);
  if (refusedAt !== undefined) pr.reviews = [{ state: "CHANGES_REQUESTED", commit: { oid: refusedAt } }];
  return pr;
}

/**
 * #2084: A PULL REQUEST THAT LOOKS EXACTLY LIKE FINISHED WORK, with one field added.
 *
 * `isDraft: false` and green, so it is past `pr-checks-failing`, which needs a red check. It CARRIES A
 * CONVINCED VERDICT AT ITS HEAD (#2176), because since that row a ready pull request with none is a
 * `draft-awaiting-verdict` subject, and these tests are about `reviewDecision`, not about review routing.
 * The `reviewDecision` is the ONLY thing that distinguishes a mergeable pull request from one GitHub is
 * holding, and until #2084 no line of this repository read it.
 * @param prNumber the pull request number
 * @param reviewDecision GitHub's review decision: a string, null, or absent
 * @param labels label names to put on the pull request
 */
function ready(prNumber: number, reviewDecision: string | null | undefined, labels: string[] = []) {
  const pr: Record<string, unknown> = { number: prNumber, isDraft: false, isCrossRepository: false, headRefOid: HEAD,
    statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }],
    author: { login: "a11ign-ai-workers" },
    comments: [{ body: `Review of #${prNumber} at \`${HEAD.slice(0, 8)}\`, by \`reviewer\`: convinced.` }],
    labels: labels.map((name) => ({ name })) };
  if (reviewDecision !== undefined) pr.reviewDecision = reviewDecision;
  return pr;
}
const blockedOrders = (prs: unknown[]) => reviewBlockedOrders(reviewBlocked(prs, ["gate"]));
const OLD_HEAD = "0ldc0mm1t0000000000000000000000f";

test("#2283 done-when 1: a labelled REFUSED PR is ITS SESSION's order, keyed without a head (#3592: and a labelled AWAITING_REVIEW one is nobody's here)", () => {
  const orders = blockedOrders([labelled(2301, "worker-9", "REVIEW_REQUIRED"),
    labelled(2302, "worker-4", "CHANGES_REQUESTED", HEAD)]);
  assert.deepEqual(orders.map((o) => [o.session, o.causeKey]), [
    ["worker-4", "worker-4/pr-review-blocked/pr-2302/REFUSED"]], "one order per labelled refusal, to its own session; the AWAITING_REVIEW one is its reviewer's");
  for (const order of orders) {
    assert.equal(order.cause, "pr-review-blocked");
    assert.ok(!order.causeKey.includes(HEAD), "the key names the state and never the head (#2084)");
  }
  const unlabelled = blockedOrders([ready(2301, "REVIEW_REQUIRED"), ready(2302, "CHANGES_REQUESTED")]);
  assert.deepEqual(unlabelled.map((o) => [o.session, o.causeKey]),
    [["product-manager", "product-manager/pr-review-blocked/2302:REFUSED"]]);
  const mixed = blockedOrders([labelled(2301, "worker-9", "CHANGES_REQUESTED", HEAD), ready(2302, "CHANGES_REQUESTED")]);
  assert.deepEqual(mixed.map((o) => o.causeKey).sort(), [
    "product-manager/pr-review-blocked/2302:REFUSED", "worker-9/pr-review-blocked/pr-2301/REFUSED"]);
});

test("#2283 done-when 2: the product-manager set order does not list a labelled PR", () => {
  const orders = blockedOrders([labelled(2301, "worker-9", "CHANGES_REQUESTED", HEAD),
    labelled(2303, "worker-9", "CHANGES_REQUESTED", HEAD), ready(2304, "CHANGES_REQUESTED")]);
  const set = orders.filter((o) => o.session === "product-manager");
  assert.equal(set.length, 1);
  assert.match(set[0].prompt, /#2304\s+REFUSED/, "the unlabelled PR stays in the set");
  assert.doesNotMatch(set[0].prompt, /#2301|#2303/, "a labelled PR is its session's, not the queue reader's");
  assert.equal(set[0].causeKey, "product-manager/pr-review-blocked/2304:REFUSED");
});

test("#2283 done-when 3: a push to a labelled PR's head does not change its causeKey", () => {
  for (const [decision, refusedAt] of [["CHANGES_REQUESTED", HEAD], ["CHANGES_REQUESTED", undefined]] as const) {
    const before = blockedOrders([labelled(2305, "worker-9", decision, refusedAt)]);
    const pushed = { ...labelled(2305, "worker-9", decision, refusedAt), headRefOid: "f".repeat(32) };
    const after = blockedOrders([pushed]);
    assert.equal(before.length, 1);
    assert.equal(before[0].causeKey, after[0].causeKey, `${decision}: the head moved and the state did not`);
  }
});

test("#2283: a refusal's FIRST FACT is the review's commit against headRefOid, in all three readings", () => {
  const at = (refusedAt?: string) => blockedOrders([labelled(2306, "worker-9", "CHANGES_REQUESTED", refusedAt)])[0].prompt;
  const live = at(HEAD);
  assert.match(live.split("\n")[1], /posted AT the current head `abc12345`.*live/, "at the head: the refusal stands");
  const stale = at(OLD_HEAD);
  assert.match(stale.split("\n")[1], /posted at `0ldc0mm1` and the head is now `abc12345`.*STILL STANDS/,
    "at an older head: the author pushed after it and only a newer review lifts it");
  assert.match(stale, /reviewer-2306/, "and the remedy names the reviewer for that pull request");
  assert.match(at().split("\n")[1], /names no commit/, "a payload that cannot say is not read as a match");
  assert.match(live, /rework is yours/);
});

test("#2283: an UNRECOGNISED decision stays at product-manager even on a labelled PR", () => {
  const orders = blockedOrders([labelled(2307, "worker-9", "A_STATE_GITHUB_HAS_NOT_SHIPPED_YET")]);
  assert.deepEqual(orders.map((o) => [o.session, o.causeKey]),
    [["product-manager", "product-manager/pr-review-blocked/2307:UNRECOGNISED"]]);
});

test("#2283: through `decide`, a labelled REFUSED PR reaches its session with the reviewer named", () => {
  const orders = decide({ prs: [labelled(2308, "worker-9", "CHANGES_REQUESTED", HEAD)], readyRows: [], required: ["gate"] });
  assert.deepEqual(orders.filter((o) => o.cause === "pr-review-blocked").map((o) => [o.cause, o.session]), [["pr-review-blocked", "worker-9"]]);
  assert.match(orders.find((o) => o.cause === "pr-review-blocked")!.prompt, /rework is yours/);
});

test("#3592: through `decide`, a labelled AWAITING_REVIEW PR earns its session NO pr-review-blocked order -- the reviewer is the one ordered", () => {
  const orders = decide({ prs: [{ ...labelled(2309, "worker-9", "REVIEW_REQUIRED"), reviews: [] }], readyRows: [], required: ["gate"] });
  assert.deepEqual(orders.filter((o) => o.cause === "pr-review-blocked"), []);
  assert.ok(orders.length > 0 && orders.every((o) => o.session === "reviewer-2309"), "the only orders for it go to reviewer-2309");
});

test("#2084: an ABSENT `reviewDecision` is UNREADABLE and emits NOTHING -- it is a fact about the gate", () => {
  assert.equal(reviewStateOf(ready(1, undefined)).code, REVIEW_STATE.UNREADABLE);
  assert.deepEqual(reviewBlocked([ready(1, undefined)], ["gate"]), []);
  assert.deepEqual(decide({ prs: [ready(1, undefined)], readyRows: [], required: ["gate"] }), []);
});

test("#2084: an UNRECOGNISED decision BLOCKS -- the `!== never` shape, and the value nobody has seen", () => {
  const reviewState = reviewStateOf(ready(1, "A_STATE_GITHUB_HAS_NOT_SHIPPED_YET"));
  assert.equal(reviewState.code, REVIEW_STATE.UNRECOGNISED);
  assert.notEqual(reviewState.code, REVIEW_STATE.APPROVED);
  assert.deepEqual(reviewBlocked([ready(1, "A_STATE_GITHUB_HAS_NOT_SHIPPED_YET")], ["gate"])
    .map((r) => r.number), [1], "and it reaches somebody rather than passing quietly");
});

test("#2084: an EMPTY decision is NOT an approval -- the #1968 state has its own name", () => {
  for (const empty of ["", null]) {
    const reviewState = reviewStateOf(ready(1, empty));
    assert.equal(reviewState.code, REVIEW_STATE.NO_DECISION);
    assert.notEqual(reviewState.code, REVIEW_STATE.APPROVED);
    assert.match(reviewState.why, /#1968 state/);
  }
  assert.equal(new Set(Object.values(REVIEW_STATE)).size, 6, "and the six are genuinely distinct");
});


const pipelinePr = (n: number, files: string[], extra: Record<string, unknown> = {}) =>
  ({ number: n, files: files.map((path) => ({ path })), changedFiles: files.length,
    author: { login: "a11ign-ai-workers" }, reviews: [], ...extra });

test("#1959 retired: an open PR touching a pipeline path with no code-owner review is NOT named", () => {
  const pr = pipelinePr(10, [".github/workflows/release.yml"]);
  assert.deepEqual(pipelineCodeownerReviewMissing([pr], comparablePrFiles([pr])), [],
    "the pipeline lane's owner has no login the gate can read: an App cannot be a code owner (a11ign#4981)");
});

test("#1959 retired: decide() orders ceo for NO pull request, a drain included", () => {
  const releasePr = pipelinePr(20, [".github/workflows/release.yml"]);
  const armPr = pipelinePr(21, [".github/workflows/auto-arm.yml"], { labels: [{ name: "session:worker-21" }] });
  for (const drain of [false, true]) {
    const orders = decide({ prs: [releasePr, armPr], readyRows: [], prFiles: comparablePrFiles([releasePr, armPr]), drain })
      .filter((o) => o.cause === "pr-codeowner-review-missing");
    assert.deepEqual(orders, [], `drain=${drain}`);
  }
});

test("#1959: the declaration is still FINISH (never withheld by a drain) and an ACTION cause (not in JUDGMENT_CAUSES)", () => {
  assert.ok(CAUSES.includes("pr-codeowner-review-missing"),
    "it must be in CAUSES or worker-profile refuses it at run time");
  assert.ok(!START_CAUSES.includes("pr-codeowner-review-missing"),
    "FINISH: the pull request already exists, and a drain is the window where leaving it unreviewed until "
    + "#1756's flip lands would cost most");
  assert.ok(!JUDGMENT_CAUSES.includes("pr-codeowner-review-missing"),
    "ACTION: the causeKey already carries the waiting set, so a review that clears one PR mints a new key");
});

test("#2113: a Ready row waiting on an HOUR is shelved before it and offered after, on one date", () => {
  const dated = readyRow(2002, { body: `${COMPLETE_BODY}\n## Not-before: 2026-09-23T06:10:00Z` });
  const clock = (iso: string) => ({ today: "2026-09-23", nowMs: Date.parse(iso) });

  const early = partitionUnclaimed([dated, readyRow(2003)], [], { clock: clock("2026-09-23T00:20:00Z") });
  assert.deepEqual(early.offerable.map((r: { number: number }) => r.number), [2003],
    "#2003 declares nothing and is still offered -- without it a gate that shelved everything would pass");
  assert.equal(early.blocked.length, 1, "shelved with a reason, never silently dropped");
  assert.equal(early.blocked[0].number, 2002);
  assert.match(early.blocked[0].reason, /not before 2026-09-23T06:10:00Z .*clears itself/,
    "the shelf line names the HOUR: a reader deciding whether to wait cannot use the day it falls in");

  const late = partitionUnclaimed([dated, readyRow(2003)], [], { clock: clock("2026-09-23T07:14:00Z") });
  assert.deepEqual(late.offerable.map((r: { number: number }) => r.number), [2002, 2003],
    "the ONLY thing that changed is the clock, so nothing else can be what released it");
  assert.deepEqual(late.blocked, []);
});

test("#2113: a date-only Ready row is offered and shelved exactly as it was before the widening", () => {
  const dated = readyRow(2002, { body: `${COMPLETE_BODY}\nNot-before: 2026-09-24` });
  for (const at of ["2026-09-23T00:00:00Z", "2026-09-23T23:59:59Z"]) {
    const { offerable, blocked } = partitionUnclaimed([dated], [],
      { clock: { today: "2026-09-23", nowMs: Date.parse(at) } });
    assert.deepEqual(offerable, [], `tomorrow's date still shelves the row at ${at}`);
    assert.match(blocked[0].reason, /not before 2026-09-24/);
  }
  const arrived = partitionUnclaimed([dated], [],
    { clock: { today: "2026-09-24", nowMs: Date.parse("2026-09-24T00:00:00Z") } });
  assert.deepEqual(arrived.offerable.map((r: { number: number }) => r.number), [2002],
    "and the day itself is not 'before' it -- the rule this field has always had");
});



/**
 * #2203's own shape: green, unheld, not a draft, approved, armed -- and DIRTY. The two merge fields are the
 * only thing that distinguishes it from a pull request that is merely waiting, and until this row no line
 * of the gate asked for either.
 * @param n the pull request number
 * @param labels label names to put on the pull request
 */
function conflicted(n: number, labels: string[] = ["session:worker-tooling"]) {
  return { ...ready(n, "APPROVED", labels), mergeStateStatus: "DIRTY", mergeable: "CONFLICTING" };
}

test("#2209 `mergeStateStatus` and `mergeable` ride on readPrs's existing call -- the fixture and the org agree", () => {
  const calls: string[][] = [];
  readPrs((args: string[]) => { calls.push(args); return "[]"; });
  assert.equal(calls.length, 1, "one call, or the fields stopped being free");
  const fields = String(calls[0][calls[0].indexOf("--json") + 1]).split(",");
  assert.ok(fields.includes("mergeStateStatus"), "the conflict predicate reads this");
  assert.ok(fields.includes("mergeable"), "and this");
  assert.ok(fields.includes("reviewDecision"), "and the #2084 field is still there");
});

test("#2209 a CONFLICTING pull request is not one that should be merging; a merely blocked one still is", () => {
  const blocked = { ...ready(2, "REVIEW_REQUIRED"), mergeStateStatus: "BLOCKED", mergeable: "MERGEABLE" };
  assert.deepEqual(shouldBeMergingPrs([conflicted(1), blocked], ["gate"]), [2],
    "the conflicting one leaves; the control -- MERGEABLE, blocked on something else -- must stay");
});

test("#2209 THE LIVE SHAPE: a conflicted, approved, green PR reaches its AUTHOR with the real state named", () => {
  const orders = decide({ prs: [conflicted(2203)], readyRows: [], required: ["gate"] });
  assert.deepEqual(orders.map((o) => o.cause), ["pr-merge-conflict"],
    "it must still reach somebody, and not as pr-green-unarmed or pr-review-blocked");
  assert.equal(orders[0].session, "worker-tooling", "the conflict is code work: the PR's own session");
  assert.ok(CAUSES.includes(orders[0].cause));
  assert.match(orders[0].prompt, /CONFLICTS with `main`/);
  assert.match(orders[0].prompt, /DO NOT ARM IT/, "the remedy pr-green-unarmed hands over cannot succeed here");
  assert.match(orders[0].prompt, /holding every Ready row that shares a file with it \(B4\)/, "the B4 consequence is said nowhere else and stays (#2538)");
  assert.doesNotMatch(orders[0].prompt, /nobody answers|should be closed/, "the closing tail repeated the preamble (#2538)");
  assert.equal(orders[0].causeKey, `worker-tooling/pr-merge-conflict/pr-2203/${HEAD.slice(0, 8)}`);
});

test("#2209 an unlabelled conflicted PR falls back to product-manager, never to nobody", () => {
  const orders = mergeConflictOrders(conflictedPrs([conflicted(7, [])], ["gate"]));
  assert.equal(orders.length, 1);
  assert.equal(orders[0].session, "product-manager");
  assert.match(orders[0].prompt, /names no session/);
});

test("#2209 the conflict cause and pr-review-blocked PARTITION one population -- no PR is named by both", () => {
  const both = { ...conflicted(9), reviewDecision: "REVIEW_REQUIRED" };
  assert.deepEqual(reviewBlocked([both], ["gate"]), [],
    "a conflicted PR is the author's rebase first; the review question comes back after it");
  assert.deepEqual(conflictedPrs([both], ["gate"]).map((p: { number: number }) => p.number), [9]);
});

test("#2209 a draft, a red PR and a held PR are other causes' subjects, never this one", () => {
  const drafted = { ...conflicted(1), isDraft: true };
  const red = { ...conflicted(3), statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "FAILURE" }] };
  const held = conflicted(5, ["hold:ceo"]);
  assert.deepEqual(conflictedPrs([drafted, red, held], ["gate"]), []);
  assert.deepEqual(decide({ prs: [red], readyRows: [], required: ["gate"] }).map((o) => o.cause),
    ["pr-checks-failing"]);
});

test("#2209 an UNREAD merge state is not read as mergeable, and not read as a conflict", () => {
  const absent = ready(4, "APPROVED");
  const unknown = { ...ready(6, "APPROVED"), mergeStateStatus: "UNKNOWN", mergeable: "UNKNOWN" };
  assert.equal(conflictStateOf(absent), "UNREAD");
  assert.equal(conflictStateOf(unknown), "UNREAD");
  assert.equal(conflictStateOf({ mergeStateStatus: "CLEAN" }), "NOT_CONFLICTING");
  assert.equal(conflictStateOf({ mergeable: "CONFLICTING" }), "CONFLICTING", "either field is enough");
  assert.equal(conflictStateOf({ mergeStateStatus: "DIRTY" }), "CONFLICTING");
  assert.deepEqual(shouldBeMergingPrs([absent, unknown], ["gate"]), [4, 6]);
  assert.deepEqual(conflictedPrs([absent, unknown], ["gate"]), []);
});

test("#2209 pr-green-unarmed keeps saying what it said for the state it was built for", () => {
  const mergeable = { ...ready(8, "APPROVED"), mergeStateStatus: "CLEAN", mergeable: "MERGEABLE" };
  assert.deepEqual(shouldBeMergingPrs([mergeable], ["gate"]), [8]);
  const orders = decide({ prs: [mergeable], readyRows: [], required: ["gate"], unarmed: [8] });
  assert.deepEqual(orders.map((o) => o.cause), ["pr-green-unarmed"]);
});



const AUTHORED = "a".repeat(40);
const OTHER_AUTHORED = "d".repeat(40);
const MERGE_UI = "b".repeat(40);
const MERGE_SESSION = "c".repeat(40);
const PATCH_A = "1".repeat(64);
const PATCH_B = "2".repeat(64);
const patched = (ids: Record<string, string>) => ({ patchIds: ids });
const verdictAt = (n: number, oid: string, word: string) =>
  ({ body: `Review of #${n} at \`${oid.slice(0, 8)}\`, by \`reviewer\`: ${word}.` });

/** A green, NON-draft pull request -- the shape #2104 had -- with an optional commit chain attached. */
const DECLARED = { exact: ["a11ign-ai-workers"], pattern: [] };
const TEST_IDENTITIES = { exact: ["a11ign-ai-workers", "worker-judge", "worker-1", "worker-tooling"], pattern: [] };
const decide = (args: Parameters<typeof decideOnHost>[0]) => decideOnHost({ identities: TEST_IDENTITIES, ...args });
const ordersFor = (pr: unknown) => decide({ prs: [pr], readyRows: [], identities: DECLARED }) as
  { cause: string, session: string, causeKey: string, prompt: string }[];

test("#2176 a green NON-DRAFT with no verdict at its head wakes its parity reviewer", () => {
  const orders = ordersFor(readyPr(9999, AUTHORED));
  assert.deepEqual(orders.map((o) => [o.session, o.cause]), [["reviewer-9999", "draft-awaiting-verdict"]]);
  assert.deepEqual(ordersFor(readyPr(9998, AUTHORED)).map((o) => o.session), ["reviewer-9998"],
    "`reviewer-<n>` for every n, exactly as for a draft");
  assert.match(orders[0].prompt, /Ready \(not a draft\) #9999/, "the wording must be true of the pull request");
  assert.doesNotMatch(orders[0].prompt, /Draft #/);
  assert.equal(ordersFor({ ...readyPr(9999, AUTHORED), isDraft: true }).length, 1);
});

test("#2176 a green NON-DRAFT carrying `not convinced` at head sends the rework to the session on its label", () => {
  const pr = readyPr(2104, AUTHORED, { comments: [verdictAt(2104, AUTHORED, "not convinced")] });
  const [order] = ordersFor(pr);
  assert.equal(order.cause, "verdict-not-convinced");
  assert.equal(order.session, "worker-judge", "the session named by the pull request's own label");
  assert.equal(order.causeKey, `worker-judge/verdict-not-convinced/pr-2104/${AUTHORED.slice(0, 8)}`);
  assert.deepEqual(ordersFor({ ...pr, isDraft: true }).map((o) => o.cause), ["verdict-not-convinced"],
    "exactly as the draft case does");
});

test("#2176 a green NON-DRAFT with a CONVINCED verdict produces NO order -- draft-convinced-not-ready stays draft-only", () => {
  const convinced = readyPr(2105, AUTHORED, { comments: [verdictAt(2105, AUTHORED, "convinced")] });
  assert.deepEqual(ordersFor(convinced), [], "already ready: there is nothing to flip");
  const refused = { ...convinced, comments: [verdictAt(2105, AUTHORED, "not convinced")] };
  assert.equal(ordersFor(refused).length, 1);
  assert.deepEqual(ordersFor({ ...convinced, isDraft: true }).map((o) => o.cause), ["draft-convinced-not-ready"]);
});

test("#3045 a head with the same PATCH keeps the SAME causeKey, whoever pushed it; a changed patch moves it", () => {
  const keyOf = (pr: unknown) => ordersFor(pr)[0].causeKey;
  const base = keyOf(readyPr(2104, AUTHORED, patched({ [AUTHORED]: PATCH_A })));
  assert.match(base, new RegExp(`/pr-2104/${PATCH_A.slice(0, 8)}$`), "keyed on the patch id, not the head");
  const merged = readyPr(2104, MERGE_UI, patched({ [AUTHORED]: PATCH_A, [MERGE_UI]: PATCH_A }));
  assert.equal(keyOf(merged), base, "an update-branch is a new head with no new work");
  const rebased = readyPr(2104, MERGE_SESSION, patched({ [MERGE_SESSION]: PATCH_A }));
  assert.equal(keyOf(rebased), base, "a rebased head is read as the same work with NO ancestor in common");
  const resolved = readyPr(2104, MERGE_UI, patched({ [AUTHORED]: PATCH_A, [MERGE_UI]: PATCH_B }));
  assert.notEqual(keyOf(resolved), base, "a merge whose conflict resolution CHANGED the patch is new work");
  assert.match(keyOf(readyPr(2104, MERGE_UI)), new RegExp(`/pr-2104/${MERGE_UI.slice(0, 8)}$`));
});

test("#3045 #2104's shape: a verdict at an EARLIER head stands while the patch is equal, and not when it is not", () => {
  const same = patched({ [AUTHORED]: PATCH_A, [MERGE_SESSION]: PATCH_A });
  const refused = readyPr(2104, MERGE_SESSION, { ...same, comments: [verdictAt(2104, AUTHORED, "not convinced")] });
  const [order] = ordersFor(refused);
  assert.equal(order.cause, "verdict-not-convinced", "rework is owed, however many merges came after");
  assert.equal(order.causeKey, `worker-judge/verdict-not-convinced/pr-2104/${PATCH_A.slice(0, 8)}`);
  assert.equal(ordersFor({ ...refused, patchIds: { [AUTHORED]: PATCH_A, [MERGE_SESSION]: PATCH_B } })[0].cause, "draft-awaiting-verdict");
  assert.equal(ordersFor({ ...refused, patchIds: undefined })[0].cause, "draft-awaiting-verdict");
  assert.deepEqual(ordersFor(readyPr(2104, MERGE_SESSION, { ...same, comments: [verdictAt(2104, MERGE_UI, "convinced")],
    patchIds: { ...same.patchIds, [MERGE_UI]: PATCH_A } })), []);
});

test("#3045 the reviewer's prompt says a verdict at an equal-patch head stands, and only when there is one", () => {
  const pr = readyPr(2104, MERGE_UI, patched({ [AUTHORED]: PATCH_A, [MERGE_UI]: PATCH_A }));
  assert.match(ordersFor(pr)[0].prompt, new RegExp(`patch \\(\`${PATCH_A.slice(0, 8)}\`\\) is the same at 2 heads`));
  assert.doesNotMatch(ordersFor(readyPr(2104, AUTHORED, patched({ [AUTHORED]: PATCH_A })))[0].prompt, /is the same at/);
});

/**
 * The diffs the fake code host is asked for, as `<base>...<head>`, and the one it answers for every head.
 * @param world the fake code host's state
 */
function diffsAsked(world: ReturnType<typeof seedWorld>) {
  const asked: string[] = [];
  const answerAnyDiff = (key: string) => { asked.push(key); return "diff --git a/x b/x\n@@ -1 +1 @@\n-a\n+b\n"; };
  Object.defineProperty(world.gate.diffs, "get", { value: answerAnyDiff });
  return asked;
}

test("#3045 withPatchIds reads patches ONLY where the review question is genuinely open", () => {
  const asked = diffsAsked(seedWorld());
  const open = readyPr(1, MERGE_UI);
  const settled = readyPr(2, MERGE_UI, { comments: [verdictAt(2, AUTHORED, "convinced")] });
  const red = readyPr(3, MERGE_UI, { statusCheckRollup: RED });
  const labelled = readyPr(5, MERGE_UI, { labels: [{ name: "awaiting-evidence" }] });
  const out = withPatchIds([open, settled, red, labelled], noGh) as { patchIds?: Record<string, string> }[];
  assert.deepEqual(asked, [`main...${MERGE_UI}`, `main...${MERGE_UI}`, `main...${AUTHORED.slice(0, 8)}`],
    "the open one at its head; the answered one at its head AND the head its verdict names; red and labelled: no call");
  assert.deepEqual(Object.keys(out[0].patchIds ?? {}), [MERGE_UI], "the positive control: the open one WAS enriched");
  assert.deepEqual(Object.keys(out[1].patchIds ?? {}), [MERGE_UI, AUTHORED.slice(0, 8)]);
  assert.deepEqual([out[2], out[3]].map((p) => p.patchIds), [undefined, undefined]);
});

test("#3045 a REFUSED read leaves the pull request as it was -- never an empty patch id", () => {
  const world = seedWorld();
  world.failures.set("compareDiffOf", new Error("HTTP 406 diff too large"));
  world.failures.set("commitShasOf", new Error("HTTP 406 diff too large"));
  const [pr] = withPatchIds([readyPr(1, MERGE_UI)], noGh) as { patchIds?: unknown }[];
  assert.equal(pr.patchIds, undefined);
  assert.equal(readPatchId(MERGE_UI, "main", noGh), null);
  assert.deepEqual(readCommitShas(1, noGh), null);
  world.failures.clear();
  world.gate.diffs.set(`main...${MERGE_UI}`, "");
  assert.equal(readPatchId(MERGE_UI, "main", noGh), patchIdOfDiff(""), "an empty diff is a real patch, not an unread one");
  const pull = { number: 1, body: "", headRefName: "agent/x", labels: [], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: "2026-10-01T00:00:00Z", comments: [] };
  world.pulls.set(1, { ...pull, commits: [] });
  assert.equal(readCommitShas(1, noGh), null, "no commits is not a list either");
  world.pulls.set(1, { ...pull, commits: [AUTHORED, MERGE_UI] });
  assert.deepEqual(readCommitShas(1, noGh), [AUTHORED, MERGE_UI]);
});

test("#3045 the patch read is counted in GH_READS", () => {
  assert.match(GH_READS.conditionalOnUnreviewedGreenPr, /compare\/\{base\}\.\.\.\{head\}/);
  assert.match(GH_READS.conditionalOnUnreviewedGreenPr, /pulls\/\{n\}\/commits/);
});



const approvalAt = (oid: string) => ({ state: "APPROVED", commit: { oid }, author: { login: "a11ign-bot" } });
/**
 * #2337's shape: green, ready, a convinced COMMENT at head, and `reviews` READ and empty.
 * @param n the pull request number
 * @param head the head commit the comment is at
 * @param extra further fields merged into the pull request
 */
const commentOnly = (n = 9999, head = AUTHORED, extra: Record<string, unknown> = {}) =>
  readyPr(n, head, { comments: [verdictAt(n, head, "convinced")], reviews: [], reviewDecision: "REVIEW_REQUIRED", ...extra });
function readyPr(prNumber: number, head: string, extra: Record<string, unknown> = {}) {
  return { number: prNumber, isDraft: false, headRefOid: head, statusCheckRollup: GREEN, isCrossRepository: false,
    author: { login: "a11ign-ai-workers" }, comments: [], labels: [{ name: "session:worker-judge" }], ...extra };
}
const unreviewed = (pr: unknown) => ordersFor(pr).filter((o) => o.cause === "verdict-comment-unreviewed");

test("#2365 a green ready PR with a convinced COMMENT and no review at head orders its parity reviewer", () => {
  const [order, ...rest] = unreviewed(commentOnly(9999));
  assert.deepEqual(rest, []);
  assert.equal(order.session, "reviewer-9999", "`reviewer-<n>`");
  assert.equal(unreviewed(commentOnly(9998))[0].session, "reviewer-9998", "and for an even number too");
  assert.match(order.prompt, /pr-review-verdict/, "it must name the remedy");
  assert.match(order.prompt, /not a new review round/);
  assert.equal(order.causeKey, `reviewer-9999/verdict-comment-unreviewed/pr-9999/${AUTHORED.slice(0, 8)}`);
  assert.deepEqual(ordersFor(commentOnly(9999)).map((o) => o.cause), ["verdict-comment-unreviewed"]);
});

test("#2365 the same pull request with an APPROVED review at head produces NO such order", () => {
  assert.equal(unreviewed(commentOnly()).length, 1);
  assert.deepEqual(unreviewed(commentOnly(9999, AUTHORED, { reviews: [approvalAt(AUTHORED)] })), []);
  assert.equal(unreviewed(commentOnly(9999, AUTHORED, { reviews: [approvalAt(OTHER_AUTHORED)] })).length, 1);
});

test("#2365 a PR-wide `reviewDecision: APPROVED` does not stand in for an approval AT this head (reviewer-2, #2388)", () => {
  const staleButApproved = commentOnly(9999, AUTHORED, { reviewDecision: "APPROVED", reviews: [approvalAt(OTHER_AUTHORED)] });
  assert.equal(unreviewed(staleButApproved).length, 1, "the stale approval must not silence the order");
  assert.deepEqual(unreviewed({ ...staleButApproved, reviews: [approvalAt(AUTHORED)] }), []);
  assert.deepEqual(unreviewed({ ...staleButApproved, reviews: undefined }), []);
});

test("#2365 `not convinced` at head, a STALE head, and an UNREAD `reviews` field each produce NO such order", () => {
  const notConvinced = commentOnly(9999, AUTHORED, { comments: [verdictAt(9999, AUTHORED, "not convinced")] });
  assert.deepEqual(unreviewed(notConvinced), [], "rework is `verdict-not-convinced`'s");
  assert.deepEqual(ordersFor(notConvinced).map((o) => o.cause).filter((c) => c !== "pr-review-blocked"),
    ["verdict-not-convinced"]);
  const stale = commentOnly(9999, AUTHORED, { comments: [verdictAt(9999, OTHER_AUTHORED, "convinced")] });
  assert.deepEqual(unreviewed(stale), [], "a comment at a head that is not this one says nothing about it");
  assert.deepEqual(ordersFor(stale).map((o) => o.cause).filter((c) => c !== "pr-review-blocked"),
    ["draft-awaiting-verdict"], "the reviewer is asked afresh");
  const unread = { ...commentOnly(), reviews: undefined };
  assert.deepEqual(unreviewed(unread), [], "an absent field is UNREAD, never 'no review'");
});

test("#2365 a HELD or RED pull request is not asked", () => {
  assert.equal(unreviewed(commentOnly()).length, 1);
  const held = commentOnly(9999, AUTHORED, { labels: [{ name: "session:worker-judge" }, { name: "hold:ceo" }] });
  assert.deepEqual(unreviewed(held), [], "held is not merging BY DECISION");
  assert.deepEqual(unreviewed(commentOnly(9999, AUTHORED, { statusCheckRollup: [] })), []);
});

test("#2365 when both apply, a DRAFT's next act is `draft-convinced-not-ready`, and the ready PR gets this one", () => {
  const draft = commentOnly(9999, AUTHORED, { isDraft: true });
  assert.deepEqual(ordersFor(draft).map((o) => o.cause), ["draft-convinced-not-ready"]);
  assert.deepEqual(ordersFor({ ...draft, isDraft: false }).map((o) => o.cause).filter((c) => c !== "pr-review-blocked"),
    ["verdict-comment-unreviewed"]);
});

test("#3045 #2365: a head with the same patch keeps the SAME causeKey; a changed patch moves it", () => {
  const keyOf = (pr: unknown) => unreviewed(pr)[0].causeKey;
  const base = keyOf(commentOnly(9999, AUTHORED, patched({ [AUTHORED]: PATCH_A })));
  const same = patched({ [AUTHORED]: PATCH_A, [MERGE_UI]: PATCH_A });
  const merged = commentOnly(9999, MERGE_UI, { ...same, comments: [verdictAt(9999, AUTHORED, "convinced")] });
  assert.equal(keyOf(merged), base, "update-branch is a new head with no new work");
  assert.deepEqual(unreviewed({ ...merged, reviews: [approvalAt(AUTHORED)] }), []);
  const changed = commentOnly(9999, OTHER_AUTHORED, { comments: [verdictAt(9999, OTHER_AUTHORED, "convinced")],
    patchIds: { [AUTHORED]: PATCH_A, [OTHER_AUTHORED]: PATCH_B } });
  assert.notEqual(keyOf(changed), base, "THE CONTROL: without it the equalities above are a constant");
  assert.equal(unreviewed({ ...changed, reviews: [approvalAt(AUTHORED)] }).length, 1);
});

test("#2365 `readPrs` asks for `reviews` -- not `latestReviews`, whose commit oid is empty -- on the one list call", () => {
  const calls: string[][] = [];
  readPrs((args: string[]) => { calls.push(args); return "[]"; });
  assert.equal(calls.length, 1);
  const fields = calls[0][calls[0].indexOf("--json") + 1].split(",");
  assert.ok(fields.includes("reviews"));
  assert.ok(!fields.includes("latestReviews"));
});


const closedOwedRow = (n: number, session: string) => ({ number: n, state: "CLOSED",
  labels: [{ name: `${ANSWER_PREFIX}${session}` }] });

test("#2202 DONE-WHEN 3: a CLOSED row still wearing answer:<session> wakes that session, and says the row is closed", () => {
  const [order] = answerOrders([closedOwedRow(1936, "orchestrator")]) as { session: string, cause: string, prompt: string }[];
  assert.deepEqual([order.session, order.cause], ["orchestrator", "answer-owed"]);
  assert.match(order.prompt, /THE ROW IS CLOSED/);
  assert.match(order.prompt, /remove its `answer:orchestrator` label/);
  const [open] = answerOrders([owedRow(1936, "orchestrator")]) as { prompt: string }[];
  assert.doesNotMatch(open.prompt, /THE ROW IS CLOSED/, "an open row is not told it is closed -- the control");
});

test("#2202: decide wakes the session for a closed row given as `answerOwed`, before every other cause", () => {
  const orders = decide({ prs: [], readyRows: [], promotableRows: [],
    answerOwed: [closedOwedRow(2034, "product-manager")] }) as { cause: string, session: string }[];
  assert.deepEqual(orders.map((o) => [o.cause, o.session]), [["answer-owed", "product-manager"]]);
});

test("#2202: readClosedAnswerRows returns the CLOSED rows carrying the repo's own answer labels -- driven with a CLOSED row, not by the shape of an argv", () => {
  const world = seedWorld();
  world.rows.set(1936, fakeRow(world, 1936, { state: "CLOSED", labels: ["answer:orchestrator"] }));
  world.rows.set(8, fakeRow(world, 8, { state: "CLOSED", labels: ["backlog"] }));
  world.rows.set(9, fakeRow(world, 9, { labels: ["answer:ceo"] }));
  world.rows.set(10, fakeRow(world, 10, { state: "CLOSED", labels: ["answered"] }));
  const rows = readClosedAnswerRows(noGh);
  assert.deepEqual(rows?.map((r: { number: number }) => r.number), [1936], "only the row that carries an answer: label, and only a CLOSED one");
});

test("#2202: readClosedAnswerRows refuses rather than reporting nobody owes anything, and asks nothing with no labels", () => {
  const host = seedHost();
  const world = host.rowsWorld;
  world.rows.set(1, fakeRow(world, 1, { state: "CLOSED", labels: ["answer:ceo"] }));
  world.failures.set("labelNamesWithPrefix", new Error("HTTP 502"));
  assert.equal(readClosedAnswerRows(noGh), null);
  world.failures.clear();
  (host.rows as { closedRowsCarryingLabels: unknown }).closedRowsCarryingLabels = () => null;
  assert.equal(readClosedAnswerRows(noGh), null, "a read answering something that is not the connection is a refusal, never an empty tracker, and a partial answer of \"who owes\" is not the whole list (#5050)");
  const bare = seedHost();
  bare.rows!.closedRowsCarryingLabels = () => { throw new Error("no search with no labels"); };
  assert.deepEqual(readClosedAnswerRows(noGh), [], "no answer: label exists, so nothing can owe -- and no search is made");
});

test("#2202: main feeds the closed-row read into `answerOwed` beside the open one, through the helper that SAYS a refusal", () => {
  const source = workGateSource();
  assert.match(source, /answerOwed: rowsOwingAnswers\(\{ openRows: allOpen, openPrs, closedRows: closedAnswerRows\(closedRows\) \}\)/,
    "a closed row owing an answer must reach `decide` -- the open read alone is the defect");
  assert.match(source, /closedRows: readClosedAnswerRows\(read, listWorkspaces === undefined \? null : \(\) => endedAnswerSessionTest\(agents, ended\)\),/, "the closed-row read is still made, as one of the follow-ups asked together (#3566)");
  assert.match(source, /function closedAnswerRows\(rows[^)]*\)[^{]* \{[^]*?NOTE: could not read the closed rows/,
    "a refused read is a line on stderr, never a silent empty list");
});


const ENDED_AT = Date.parse("2026-09-26T05:00:00Z");
/** Runs `withoutEndedAnswerSessions` over `rows` with `live` workspaces and `ended` evidence; returns the orders and what was said. */
const settleAnswers = (rows: unknown[], live: string[] | null, ended: Record<string, number> | Error) => {
  const said: string[] = [];
  const kept = withoutEndedAnswerSessions(rows, { agents: () => live,
    ended: () => { if (ended instanceof Error) throw ended; return new Map(Object.entries(ended)); },
    say: (line: string) => said.push(line) });
  return { orders: answerOrders(withAnswerLabel(kept)) as { session: string, subject: string }[], said };
};

test("#2609 DONE-WHEN 1+4: a closed row's answer: for an ENDED session (absent from herdr, teardown recorded) orders nobody, "
  + "and the line says GONE rather than busy", () => {
  const { orders, said } = settleAnswers([closedOwedRow(2116, "worker-8")], ["ceo"], { "worker-8": ENDED_AT });
  assert.deepEqual(orders, []);
  assert.equal(said.length, 1);
  assert.match(said[0], /SKIPPED answer-owed for worker-8 on closed row #2116: that session has ENDED/);
  assert.doesNotMatch(said[0], /busy/i, "names the session as gone, not as busy");
});

test("#2609 DONE-WHEN 3+4: the LIVE session's closed-row question still wakes it, even when the ledger says it ended once", () => {
  const { orders, said } = settleAnswers([closedOwedRow(1936, "worker-8")], ["worker-8"], { "worker-8": ENDED_AT });
  assert.deepEqual(orders.map((o) => o.session), ["worker-8"], "live wins: a reused label is not gone");
  assert.deepEqual(said, []);
  const standing = settleAnswers([closedOwedRow(2034, "product-manager")], ["product-manager"], {});
  assert.deepEqual(standing.orders.map((o) => o.session), ["product-manager"]);
});

test("#2609 DONE-WHEN 2+4: ABSENT IS NOT ENDED -- a session that has not started, and a herdr that does not answer, skip nothing", () => {
  const notStarted = settleAnswers([closedOwedRow(2500, "reviewer-2500")], ["ceo"], { "worker-8": ENDED_AT });
  assert.deepEqual(notStarted.orders.map((o) => o.session), ["reviewer-2500"], "absent with no teardown record keeps its order");
  const blip = settleAnswers([closedOwedRow(2116, "worker-8")], null, { "worker-8": ENDED_AT });
  assert.deepEqual(blip.orders.map((o) => o.session), ["worker-8"], "herdr silent classifies nothing");
  assert.match(blip.said.join(""), /herdr did not answer/);
  const unreadable = settleAnswers([closedOwedRow(2116, "worker-8")], ["ceo"], new Error("EACCES: permission denied"));
  assert.deepEqual(unreadable.orders.map((o) => o.session), ["worker-8"], "evidence that cannot be read drops nothing");
  assert.match(unreadable.said.join(""), /could not be read \(EACCES/);
});

test("#2609: only the ended session's label is taken off a row that carries two, and the `engineers` pool is never gone", () => {
  const row = { number: 7, state: "CLOSED", labels: [{ name: "answer:worker-8" }, { name: "answer:ceo" }, { name: "lane:any" }] };
  const { orders } = settleAnswers([row], ["ceo"], { "worker-8": ENDED_AT });
  assert.deepEqual(orders.map((o) => o.session), ["ceo"]);
  assert.deepEqual(settleAnswers([closedOwedRow(8, "engineers")], [], { engineers: ENDED_AT }).orders.map((o) => o.session), ["engineers"]);
});

test("#2609: a quiet tracker pays nothing -- no closed row wearing an answer: label asks herdr or the ledgers at all", () => {
  const boom = () => { throw new Error("must not be asked"); };
  const rows = [{ number: 1, state: "CLOSED", labels: [{ name: "lane:any" }] }];
  assert.equal(withoutEndedAnswerSessions(rows, { agents: boom, ended: boom, say: boom }), rows);
});

test("#2609: `endedSessionLabels` reads a teardown's record, and a label that STARTED AGAIN is not ended", () => {
  const dir = realpathSync(tmpDir("a11y-ended-labels-"));
  const at = (ms: number) => new Date(ms).toISOString();
  writeFileSync(join(dir, "spare-cycles"), [JSON.stringify({ role: "worker-8", at: ENDED_AT }), "not json",
    JSON.stringify({ role: "worker-9", at: ENDED_AT })].join("\n") + "\n");
  writeFileSync(join(dir, "reviewer-endings"), `${JSON.stringify({ session: "reviewer-2401", at: at(ENDED_AT) })}\n`);
  writeFileSync(join(dir, "spare-instances.json"), JSON.stringify({ "worker-9": { spawnedAt: ENDED_AT } }));
  const ended = endedSessionLabels({ dir });
  assert.deepEqual([...ended.keys()].sort(), ["reviewer-2401", "worker-8"],
    "worker-9 started at the ending's own instant (>=), so it is a later instance and is not ended");
  writeFileSync(join(dir, "spare-instances.json"), JSON.stringify({ "worker-9": { spawnedAt: ENDED_AT - 1 } }));
  assert.ok(endedSessionLabels({ dir }).has("worker-9"), "THE CONTROL: a registry entry OLDER than the ending leaves it ended");
  assert.equal(endedSessionLabels({ dir: join(dir, "nowhere") }).size, 0, "no ledgers is no evidence, not an error");
  writeFileSync(join(dir, "spare-instances.json"), "{ torn");
  assert.throws(() => endedSessionLabels({ dir }), "an unreadable registry is a lost reading and THROWS -- nothing is dropped on it");
});

test("#2609: `closedAnswerRows` runs the ended-session filter on what `readClosedAnswerRows` returned", () => {
  const source = workGateSource();
  assert.match(source, /function closedAnswerRows\(rows[^)]*\)[^{]* \{[^]*?return withoutEndedAnswerSessions\(rows\);/);
});


/**
 * Runs `withPrOwners` over one PR through the same seams `main` wires, with `live` workspaces and `ended` evidence.
 * @param pr the pull request being owned
 * @param live the workspaces still live, or null when unread
 * @param ended the sessions that ended with their end times, or an error
 * @param rows the open rows to read owners from
 */
const ownerAfterEndings = (pr: object, live: string[] | null, ended: Record<string, number> | Error, rows: unknown[] = []) => {
  const said: string[] = [];
  const [settled] = withPrOwners([pr], rows, () => null, { agents: () => live,
    ended: () => { if (ended instanceof Error) throw ended; return new Map(Object.entries(ended)); },
    say: (line: string) => said.push(line) });
  return { owner: ownerOfPr(settled), said, settled };
};
const PR_55 = { number: 55, repoKey: "a11ign/agent-org", headRefName: "agent/some-branch", labels: [{ name: "session:worker-3064" }] };

test("#3093: a PR labelled for an ENDED session (absent from herdr, teardown recorded) is ordered to ceo, never to the dead seat", () => {
  const { owner, settled } = ownerAfterEndings(PR_55, ["ceo"], { "worker-3064": ENDED_AT });
  assert.deepEqual(owner, { session: "ceo", source: "ceo" });
  assert.equal(settled.labelEnded, true);
});

test("#3093: an ended label falls to the LOWER rungs first -- a live row owner is named, with source closing-row", () => {
  const rows = [{ number: 3064, labels: [{ name: "in-progress" }, { name: "session:worker-3070" }] }];
  const pr = { ...PR_55, closingIssuesReferences: [{ number: 3064 }] };
  assert.deepEqual(ownerAfterEndings(pr, ["ceo"], { "worker-3064": ENDED_AT }, rows).owner, { session: "worker-3070", source: "closing-row" });
});

test("#3093 POSITIVE CONTROLS: a live label, an absent session with NO teardown record, a silent herdr and an unreadable ledger all KEEP the label", () => {
  const kept = { session: "worker-3064", source: "label" };
  assert.deepEqual(ownerAfterEndings(PR_55, ["worker-3064"], { "worker-3064": ENDED_AT }).owner, kept, "live wins: a reused label is not gone");
  assert.deepEqual(ownerAfterEndings(PR_55, ["ceo"], { "worker-8": ENDED_AT }).owner, kept, "absent without a record is not ended");
  const blip = ownerAfterEndings(PR_55, null, { "worker-3064": ENDED_AT });
  assert.deepEqual(blip.owner, kept, "herdr silent classifies nothing");
  assert.match(blip.said.join(""), /herdr did not answer/);
  const unreadable = ownerAfterEndings(PR_55, ["ceo"], new Error("EACCES: permission denied"));
  assert.deepEqual(unreadable.owner, kept, "evidence that cannot be read classifies nothing");
  assert.match(unreadable.said.join(""), /could not be read \(EACCES/);
});

test("#3093: the `engineers` pool is never ended, and a PR with no label pays neither herdr nor the ledgers", () => {
  assert.deepEqual(ownerAfterEndings({ ...PR_55, labels: [{ name: "session:engineers" }] }, [], { engineers: ENDED_AT }).owner,
    { session: "engineers", source: "label" });
  const boom = () => { throw new Error("must not be asked"); };
  const unlabelled = [{ ...PR_55, labels: [] }];
  assert.equal(withEndedLabels(unlabelled, { agents: boom, ended: boom, say: boom }), unlabelled);
});

test("#3093: a caller that names no source is not answered by this host -- withPrOwners without `io` classifies nothing", () => {
  const [pr] = withPrOwners([PR_55], [], () => null);
  assert.equal(pr.labelEnded, undefined);
  assert.equal(ownerOfPr(pr).source, "label");
});

test("#3093: `main` hands withPrOwners the LIVE herdr and ledger readers", () => {
  const source = workGateSource();
  assert.match(source, /withPrOwners\([^\n]*stampLookup\(\), \{ agents: liveWorkspaceLabels, ended: endedSessionLabels \}\)/);
});

test("#3093: the order for an ended-label PR goes to ceo, and says the label names an ENDED session and asks to re-lane or close", () => {
  const [pr] = withPrOwners([{ ...draft(55, RED), isDraft: false, labels: [{ name: "session:worker-3064" }] }], [], () => null,
    { agents: () => ["ceo"], ended: () => new Map([["worker-3064", ENDED_AT]]) });
  const [order] = decide({ prs: [pr], readyRows: [], ownerlessAsk: false });
  assert.equal(order.session, "ceo");
  for (const pattern of [/its `session:` label names `worker-3064`, which has ENDED/, /Re-lane it .*or close it/]) {
    assert.match(order.prompt, pattern);
  }
  assert.doesNotMatch(order.prompt, /It carries your session label/);
  const untouched = decide({ prs: [{ ...draft(55, RED), isDraft: false, labels: [{ name: "session:worker-3064" }] }], readyRows: [], ownerlessAsk: false });
  assert.equal(untouched[0].session, "worker-3064", "THE CONTROL: with the label not ended, the same PR still orders to its owner");
});


/**
 * A PR as `readPrs` returns one: `isDraft` and `headRefOid` present, `state` absent (it asks `--state open`).
 * @param n the pull request number
 * @param names label names to attach
 */
const prWithLabels = (n: number, ...names: string[]) => ({ number: n, isDraft: false, isCrossRepository: false, headRefOid: "abc123",
  labels: names.map((name) => ({ name })) });

test("#2492 DONE-WHEN 1: a PR carrying answer:worker-tooling emits ONE order, worker-tooling/answer-owed/row-<n>, through decide", () => {
  const orders = decide({ prs: [], readyRows: [], promotableRows: [],
    answerOwed: withAnswerLabel([prWithLabels(2376, `${ANSWER_PREFIX}worker-tooling`)]) }) as
    { cause: string, session: string, causeKey: string }[];
  assert.deepEqual(orders.map((o) => [o.cause, o.session, o.causeKey]),
    [["answer-owed", "worker-tooling", "worker-tooling/answer-owed/row-2376"]]);
});

test("#2492 DONE-WHEN 2: the same PR WITHOUT the label emits none, and the same label on an ISSUE still emits exactly one", () => {
  assert.deepEqual(answerOrders(withAnswerLabel([prWithLabels(2376, "in-progress")])), [],
    "the negative control: a PR owing nobody wakes nobody");
  const issue = answerOrders([owedRow(2377, "worker-tooling")]) as { causeKey: string }[];
  assert.deepEqual(issue.map((o) => o.causeKey), ["worker-tooling/answer-owed/row-2377"],
    "an issue owing an answer is unchanged");
  const both = answerOrders([owedRow(2377, "worker-tooling"), prWithLabels(2376, `${ANSWER_PREFIX}worker-tooling`)]) as
    { causeKey: string }[];
  assert.deepEqual(both.map((o) => o.causeKey).sort(),
    ["worker-tooling/answer-owed/row-2376", "worker-tooling/answer-owed/row-2377"],
    "one number is one thing: an issue and a PR are two orders, never one each twice");
});

test("#2492 DONE-WHEN 3: the prompt says pull request for a PR and row for an issue, and a PR with no `state` reads as open", () => {
  const [pr] = answerOrders([prWithLabels(2376, `${ANSWER_PREFIX}ceo`)]) as { prompt: string }[];
  assert.match(pr.prompt, /^#2376 IS A PULL REQUEST WAITING ON AN ANSWER FROM YOU/);
  assert.match(pr.prompt, /ANSWER ON THE PULL REQUEST, then remove its `answer:ceo` label/);
  assert.doesNotMatch(pr.prompt, /THE ROW IS CLOSED|that row's/, "a PR from `readPrs` is open, and is not called a row");
  const [row] = answerOrders([owedRow(2377, "ceo")]) as { prompt: string }[];
  assert.match(row.prompt, /^#2377 IS WAITING ON AN ANSWER FROM YOU/);
  assert.match(row.prompt, /ANSWER ON THE ROW, then remove its `answer:ceo` label/);
  assert.doesNotMatch(row.prompt, /pull request/i, "the control: an issue is never called a pull request");
});

test("#2492 DONE-WHEN 4: the PR half feeds the SAME answerOwed input, so answer-owed still orders before every other cause", () => {
  const orders = decide({ prs: [openPr(5, "")], readyRows: [], promotableRows: [],
    answerOwed: [...withAnswerLabel([owedRow(2377, "ceo")]), ...withAnswerLabel([prWithLabels(2376, `${ANSWER_PREFIX}ceo`)])] }) as
    { cause: string, causeKey: string }[];
  assert.deepEqual(orders.slice(0, 2).map((o) => [o.cause, o.causeKey]),
    [["answer-owed", "ceo/answer-owed/row-2377"], ["answer-owed", "ceo/answer-owed/row-2376"]]);
});

test("#2492: rowsOwingAnswers carries a labelled PR beside the open and closed rows, and a PR without the label adds nothing", () => {
  const reads = { openRows: [owedRow(2377, "ceo")], closedRows: [closedOwedRow(1936, "orchestrator")] };
  const numbers = (openPrs: unknown[]) => (rowsOwingAnswers({ ...reads, openPrs }) as { number: number }[]).map((r) => r.number);
  assert.deepEqual(numbers([prWithLabels(2376, `${ANSWER_PREFIX}worker-tooling`)]), [2377, 2376, 1936]);
  assert.deepEqual(numbers([prWithLabels(2376, "in-progress")]), [2377, 1936], "the negative control: the label decides, not the PR");
  assert.deepEqual(numbers([]), [2377, 1936]);
});


const NOW_MS = Date.parse("2026-09-26T12:00:00Z");
const MINUTE_MS = 60_000;

/**
 * One open row's facts as `readRowsOffBoard` reads them; `ageMs` is how long ago it was created.
 * @param number the issue number
 * @param onBoard whether the row is on the project board, or null when unread
 * @param ageMs how long ago the row was created
 */
function boardFacts(number: number, onBoard: boolean | null, ageMs = 60 * MINUTE_MS) {
  return { number, title: `row ${number}`, createdMs: NOW_MS - ageMs, onBoard };
}

/**
 * One `repository.issues` node as GitHub returns it: the projects an issue is an item of, by number.
 * @param number the issue number
 * @param projects the project numbers the issue is an item of
 * @param options the optional fields of the node
 * @param options.createdAt when the issue was created
 * @param options.totalCount how many projects the node reports
 */
function issueNode(number: number, projects: number[], { createdAt = "2026-09-26T08:00:00Z", totalCount = projects.length } = {}) {
  return { number, title: `row ${number}`, createdAt,
    projectItems: { totalCount, nodes: projects.map((n) => ({ project: { number: n } })) } };
}

/** A `gh` fake serving `pages` in order, recording every argv it was asked. */
function graphqlPages(pages: unknown[]) {
  const calls: string[][] = [];
  const run = (args: string[]) => {
    calls.push(args);
    const page = pages[calls.length - 1];
    if (page === undefined) throw new Error("asked for a page the fake does not have");
    return JSON.stringify(page);
  };
  return { run, calls };
}

const page = (nodes: unknown[], next: string | null = null) => ({ data: { repository: { issues: { nodes,
  pageInfo: { hasNextPage: next !== null, endCursor: next } } } } });

test("#2075 DONE-WHEN 1: an open row with no Project 1 item yields ONE row-off-board order for product-manager naming it", () => {
  const orders = rowOffBoardOrders([boardFacts(2068, false), boardFacts(2028, true)], NOW_MS);
  assert.equal(orders.length, 1);
  assert.equal(orders[0].session, "product-manager");
  assert.equal(orders[0].cause, "row-off-board");
  assert.match(orders[0].prompt, /#2068 row 2068/);
  assert.doesNotMatch(orders[0].prompt, /#2028/, "the boarded row is not named: the order is about the absent one");
  assert.match(orders[0].prompt, /DOES NOT BOARD THE ROW FOR YOU/, "it reports; the Status is a judgment and is not made here");
});

test("#2075 DONE-WHEN 2 (the half that matters): a board where every open row is boarded emits NO order", () => {
  assert.deepEqual(rowOffBoardOrders([boardFacts(1, true), boardFacts(2, true)], NOW_MS), []);
  assert.deepEqual(rowOffBoardOrders([], NOW_MS), [], "an empty tracker is not a finding either");
  assert.deepEqual(rowOffBoardOrders(null, NOW_MS), [], "could not ask is silence, and the tick says so on stderr");
  assert.deepEqual(rowOffBoardOrders(undefined, NOW_MS), [], "not asked at all is silence too");
  assert.equal(rowOffBoardOrders([boardFacts(1, true), boardFacts(2, false)], NOW_MS).length, 1);
});

test("#2075 DONE-WHEN 3 (freshness): a row on the board that was added seconds ago is NOT reported, and neither is a row too young to have been boarded", () => {
  const { run, calls } = graphqlPages([page([issueNode(2075, [1], { createdAt: "2026-09-26T11:59:30Z" })])]);
  const facts = readRowsOffBoard(run);
  assert.deepEqual(rowsOffBoard(facts!, NOW_MS), [], "the issue's own projectItems says it is on Project 1");
  assert.ok(calls.every((argv) => argv[0] === "api" && argv[1] === "graphql" && !argv.join(" ").includes("item-list")),
    "the board LISTING, which lagged ~4 minutes behind an add, is never read");
  const young = boardFacts(2100, false, ROW_OFF_BOARD_GRACE_MS - 1);
  assert.deepEqual(rowsOffBoard([young], NOW_MS), [], "younger than the grace: row-file may still be about to add it");
  assert.deepEqual(rowsOffBoard([{ ...young, createdMs: NOW_MS - ROW_OFF_BOARD_GRACE_MS }], NOW_MS).map((r) => r.number), [2100],
    "POSITIVE CONTROL: at the grace it is reported, so the filter is a boundary and not a blanket");
});

test("#2075: the causeKey names the SET -- it changes when the set changes and does not when it does not", () => {
  const key = (rows: [number, boolean][]) => rowOffBoardOrders(rows.map(([n, on]) => boardFacts(n, on)), NOW_MS)[0]?.causeKey;
  assert.equal(key([[2068, false], [2070, false]]), "product-manager/row-off-board/2068.2070");
  assert.equal(key([[2070, false], [2068, false]]), key([[2068, false], [2070, false]]), "order of the read does not mint a new key");
  assert.equal(key([[2068, false], [2070, false], [9, true]]), key([[2068, false], [2070, false]]),
    "boarded rows joining or leaving the population do not change it");
  assert.notEqual(key([[2068, false], [2070, false]]), key([[2068, false]]), "a row boarded leaves the set: a new question");
  assert.notEqual(key([[2068, false], [2070, false]]), key([[2068, false], [2071, false]]),
    "same size, different rows: a count would collide (#1799)");
});

test("#2075: a row whose membership could not be told is neither reported off the board nor counted boarded", () => {
  assert.deepEqual(rowsOffBoard([boardFacts(7, null)], NOW_MS), []);
  const truncated = issueNode(8, [5, 6], { totalCount: 11 });
  const [offBoard] = readRowsOffBoard(graphqlPages([page([truncated])]).run)!;
  assert.equal(offBoard.onBoard, null, "a partial item list is not proof of absence");
});

test("#2075: readRowsOffBoard reads membership of PROJECT 1 specifically, across pages", () => {
  const { run, calls } = graphqlPages([
    page([issueNode(1, [1]), issueNode(2, [])], "cursor-1"),
    page([issueNode(3, [2]), issueNode(4, [2, 1])]),
  ]);
  const facts = readRowsOffBoard(run)!;
  assert.deepEqual(facts.map((f) => [f.number, f.onBoard]), [[1, true], [2, false], [3, false], [4, true]],
    "an item on some OTHER project (3) is not an item on Project 1");
  assert.equal(calls.length, 2);
  assert.ok(!calls[0].join(" ").includes("after="), "the first page has no cursor");
  assert.ok(calls[1].includes("after=cursor-1"), "the second page is asked with the first's cursor");
  assert.deepEqual(rowsOffBoard(facts, NOW_MS).map((r) => r.number), [2, 3]);
});

test("#2075: a refused, errored, malformed or never-ending read is `null` -- never an empty board", () => {
  assert.equal(readRowsOffBoard(() => { throw new Error("HTTP 403"); }), null, "gh exited non-zero");
  assert.equal(readRowsOffBoard(() => "not json"), null);
  assert.equal(readRowsOffBoard(() => JSON.stringify({ data: { repository: null } })), null);
  assert.equal(readRowsOffBoard(() => JSON.stringify({ ...page([issueNode(1, [1])]), errors: [{ message: "boom" }] })), null,
    "errors beside data is refused before data is trusted (#555)");
  const forever = () => JSON.stringify(page([issueNode(1, [1])], "more"));
  assert.equal(readRowsOffBoard(forever), null, "a list still paging at the cap is not a whole list");
  assert.ok(Array.isArray(readRowsOffBoard(graphqlPages([page([issueNode(1, [1])])]).run)));
});

test("#2075: rowsOffBoardOrSay says on stderr when it could not ask, and is silent when it did", () => {
  const refusedLines: string[] = [];
  const refused = rowsOffBoardOrSay((line: string) => refusedLines.push(line), [], () => { throw new Error("gh exited 4: not logged in"); });
  assert.equal(refused, null);
  assert.match(refusedLines.join(""), /CANNOT ASK which open rows are off Project 1.*not a clean board/);
  const answeredLines: string[] = [];
  const answered = rowsOffBoardOrSay((line: string) => answeredLines.push(line), [], graphqlPages([page([issueNode(1, [1])])]).run);
  assert.ok(Array.isArray(answered), "the control: a healthy page is read");
  assert.deepEqual(answeredLines, [], "a read that answered says nothing");
});

test("#2075: row-off-board is a JUDGMENT cause and FINISH, and `decide` emits it from `offBoard` and from nothing else", () => {
  assert.ok(CAUSES.includes("row-off-board"));
  assert.ok(JUDGMENT_CAUSES.includes("row-off-board"), "its answer is durable: an unchanged set is not re-asked on the action expiry");
  assert.ok(!START_CAUSES.includes("row-off-board"), "boarding takes on no work");
  const base = { prs: [], readyRows: [] };
  const causes = (state: object) => (decide({ ...base, ...state }) as { cause: string }[]).map((o) => o.cause);
  const old = { ...boardFacts(2068, false), createdMs: Date.now() - 60 * MINUTE_MS };
  assert.deepEqual(causes({ offBoard: [old] }), ["row-off-board"]);
  assert.deepEqual(causes({}), [], "a caller that did not ask emits nothing");
  assert.deepEqual(causes({ offBoard: null }), [], "a caller whose read was refused emits nothing");
  assert.deepEqual(causes({ offBoard: [old], drain: true }), ["row-off-board"], "a drain does not withhold it");
});


/**
 * #2729 and #2730 read `ready` for ~38h with no `## Open-check`, and `row-claim` refused both
 * (`NOT CLAIMED: ... is missing Open-check`). The pool counted them, so `ready-queue-empty` never fired and
 * every engineer waited on a queue with nothing takeable. `missingTemplateFields` is the rule the claim
 * applies, imported unchanged -- so the gate and the claim cannot disagree about what is claimable.
 */
const NO_OPEN_CHECK = "## Region\n\nx.mjs\n\n## Acceptance\n\nnpm test\n";
const BACKLOG = [{ number: 800, labels: [{ name: "backlog" }] }];
const shelfCauses = (orders: { cause: string }[]) => orders.map((o) => o.cause).sort();

test("#2791: two unclaimable Ready rows and a promotable backlog -- ready-queue-empty FIRES; completed, it does not", () => {
  const incomplete = [readyRow(2729, { body: NO_OPEN_CHECK }), readyRow(2730, { body: "" })];
  const orders = decide({ prs: [], readyRows: incomplete, promotableRows: BACKLOG, prFiles: [] });
  const [shelf] = orders.filter((o: { cause: string }) => o.cause === "ready-queue-empty");
  assert.ok(shelf, "the pool has nothing an engineer can claim, so product-manager is asked to promote");
  assert.match(shelf.prompt, /#2729: its body has no `## Open-check`/);
  assert.match(shelf.prompt, /#2730: its body has no `## Region`, `## Acceptance`, `## Open-check`/);
  assert.equal(orders.filter((o: { cause: string }) => o.cause === "ready-row-unclaimed").length, 0,
    "and neither is offered: that order ends in a refused claim");
  const complete = incomplete.map((r) => ({ ...r, body: COMPLETE_BODY }));
  const control = decide({ prs: [], readyRows: complete, promotableRows: BACKLOG, prFiles: [] });
  assert.deepEqual(shelfCauses(control), ["ready-row-unclaimed", "ready-row-unclaimed"],
    "the same rows with the sections present are offered and the shelf is not empty");
});

test("#2791: it is not silent -- one order per row naming the missing sections, keyed so it stops when they are added", () => {
  const rows = [readyRow(2730, { body: "" }), readyRow(2729, { body: NO_OPEN_CHECK })];
  const orders = decide({ prs: [], readyRows: rows }).filter((o: { cause: string }) => o.cause === "ready-row-incomplete");
  assert.deepEqual(orders.map((o: { subject: string }) => o.subject), ["row-2729", "row-2730"], "oldest first");
  assert.ok(orders.every((o: { session: string }) => o.session === "product-manager"));
  assert.match(orders[0].prompt, /no `## Open-check`/);
  assert.doesNotMatch(orders[0].prompt, /`## Region`|`## Acceptance`/, "only what is MISSING is named");
  assert.equal(orders[0].discriminator, "Open-check");
  assert.match(orders[1].causeKey, /row-2730\/Region\+Acceptance\+Open-check$/);
  assert.deepEqual(decide({ prs: [], readyRows: [readyRow(2729, { body: COMPLETE_BODY })] })
    .filter((o: { cause: string }) => o.cause === "ready-row-incomplete"), []);
  const other = decide({ prs: [], readyRows: [readyRow(2729, { body: "## Region\n\nx\n\n## Open-check\n\ny\n" })] })
    .filter((o: { cause: string }) => o.cause === "ready-row-incomplete");
  assert.notEqual(other[0].causeKey, orders[0].causeKey);
});

test("#2791: the shelved row is SHELVED with its reason, and a row whose body was never read is left alone", () => {
  const { offerable, blocked } = partitionUnclaimed([readyRow(2729, { body: NO_OPEN_CHECK }), readyRow(2731)], [], {});
  assert.deepEqual(offerable.map((r: { number: number }) => r.number), [2731],
    "no `body` key is 'not asked', never 'asked and empty' -- otherwise every body-less caller shelves its whole queue");
  assert.equal(blocked.length, 1);
  assert.match(blocked[0].reason, /no `## Open-check` -- `row-claim` refuses it/);
  const claimed = readyRow(2732, { body: "", labels: [{ name: "ready" }, { name: "in-progress" }] });
  assert.deepEqual(decide({ prs: [], readyRows: [claimed] }).filter((o: { cause: string }) => o.cause === "ready-row-incomplete"), [],
    "a held row is its holder's, and the claim it went through already required the sections");
});

test("#2791: readReadyRows asks for `body`, so the gate reads the same field the claim does", () => {
  const calls: string[][] = [];
  readReadyRows((args: string[]) => { calls.push(args); return connectionOf([]); });
  assert.deepEqual(readsRowsByLabel(calls[0]), { label: "ready", state: "OPEN" });
  const selection = /nodes\{(.*)\}\}\}\}$/.exec(String(calls[0].find((arg) => arg.startsWith("query="))))?.[1] ?? "";
  assert.match(selection, /(^| )body( |$)/);
});


const CLOSES_NOW = Date.parse("2026-09-30T13:00:00Z");
/**
 * An open PR declaring `Closes #<prNumber + 1000>`; `resolved` is what GitHub answered (`null` = the field was not read).
 * @param prNumber the pull request number
 * @param resolved the issue numbers GitHub resolved the pull request to, or null when not read
 * @param body the pull request body that declares the link
 */
function closesPr(prNumber: number, resolved: number[] | null, body = `Closes #${prNumber + 1000}`) {
  return { ...draft(prNumber, GREEN), body, createdAt: "2026-09-30T10:00:00Z",
    ...(resolved === null ? {} : { closingIssuesReferences: resolved.map((number) => ({ number })) }) };
}
const FOUR_UNRESOLVED = [closesPr(1, []), closesPr(2, []), closesPr(3, []), closesPr(4, [])];

test("#2823: four open PRs declaring a Closes that GitHub resolved nothing for wake `product-manager` ONCE, with the answer", () => {
  const orders = closesUnresolvedOrders(FOUR_UNRESOLVED, CLOSES_NOW);
  assert.equal(orders.length, 1, "one order for the condition, not one per pull request");
  const [order] = orders;
  assert.deepEqual([order.session, order.cause], ["product-manager", "closes-unresolved-repo-wide"]);
  assert.ok(CAUSES.includes(order.cause) && JUDGMENT_CAUSES.includes(order.cause) && !START_CAUSES.includes(order.cause));
  for (const n of [1, 2, 3, 4]) assert.ok(order.prompt.includes(`#${n}`), `the order names #${n}`);
  assert.match(order.prompt, /oldest open 3h/, "and says how long the condition has stood");
  assert.equal(order.causeKey, "product-manager/closes-unresolved-repo-wide/1+2+3+4", "keyed on the SET of pull requests");
  assert.deepEqual(closesUnresolvedOrders([...FOUR_UNRESOLVED].reverse(), CLOSES_NOW)[0].causeKey, order.causeKey,
    "and the read order does not change the key");
  assert.deepEqual(decide({ prs: FOUR_UNRESOLVED, readyRows: [] }).filter((o) => o.cause === order.cause).length, 1,
    "`decide` emits it -- a builder nobody calls wakes nobody");
});

test("#2823: the order clears when ANY of them resolves, and is silent on every non-repo-wide shape", () => {
  const key = (prs: unknown[]) => closesUnresolvedOrders(prs, CLOSES_NOW).map((o) => o.causeKey);
  assert.deepEqual(key([closesPr(1, []), closesPr(2, []), closesPr(3, []), closesPr(4, [999])]), [],
    "the newest PR resolved -- GitHub is resolving, so it is not repo-wide");
  assert.deepEqual(key([closesPr(1, []), closesPr(2, []), closesPr(3, [998]), closesPr(4, [])]), [],
    "a sibling resolved");
  assert.deepEqual(key(FOUR_UNRESOLVED.slice(0, 3)), [], "one under test plus only two siblings is 'cannot say', not a fault");
  assert.deepEqual(key([closesPr(1, []), closesPr(2, []), closesPr(3, []), closesPr(4, [], "Closes: none -- docs")]), [],
    "a PR declaring `none` is no sibling and no subject");
  assert.deepEqual(key(FOUR_UNRESOLVED.map((pr) => closesPr(pr.number, null))), [],
    "an unread `closingIssuesReferences` is not asked, and never reads as 'resolved nothing'");
  assert.deepEqual(closesUnresolvedOrders(null, CLOSES_NOW), [], "a refused PR read has no PRs to name");
  assert.equal(closesUnresolvedPrs(FOUR_UNRESOLVED).length, 4, "the positive control for every emptiness above");
});

test("#2823: a fifth PR changes the key (a new set is a new condition), and a missing createdAt drops only the age", () => {
  const five = [...FOUR_UNRESOLVED, closesPr(5, [])];
  assert.equal(closesUnresolvedOrders(five, CLOSES_NOW)[0].causeKey, "product-manager/closes-unresolved-repo-wide/1+2+3+4+5");
  const undated = FOUR_UNRESOLVED.map((pr) => ({ ...pr, createdAt: undefined }));
  const [order] = closesUnresolvedOrders(undated, CLOSES_NOW);
  assert.ok(order && !order.prompt.includes("oldest open"));
});

test("#2823: readPrs asks for `closingIssuesReferences` and `createdAt`, the two fields the Closes cause reads", () => {
  const calls: string[][] = [];
  readPrs((args: string[]) => { calls.push(args); return "[]"; });
  const fields = String(calls[0][calls[0].indexOf("--json") + 1]).split(",");
  assert.ok(fields.includes("closingIssuesReferences") && fields.includes("createdAt"));
});


const PRIMARY_DIRTY_BEHIND = { sha: "a5f407d4f0000000", originSha: "9c6ab24630000000", behind: 41, ahead: 0,
  dirty: ["packages/lab/src/capture-screenreader-dataset.mjs", "packages/lab/src/packaging/wake-by-hand.test.ts"] };
const PRIMARY_CURRENT = { sha: "9c6ab24630000000", originSha: "9c6ab24630000000", behind: 0, ahead: 0, dirty: [] };

test("#2781 POSITIVE CONTROL: a dirty, behind primary wakes ceo naming the dirty paths, the shas and the distance", () => {
  const orders = primaryStaleOrders(PRIMARY_DIRTY_BEHIND);
  assert.equal(orders.length, 1);
  const [order] = orders;
  assert.equal(order.session, "ceo", "ceo owns the primary (.github/CLAUDE.md)");
  assert.equal(order.cause, "primary-stale");
  for (const pattern of [/capture-screenreader-dataset\.mjs/, /wake-by-hand\.test\.ts/, /41 commit\(s\) behind/,
    /a5f407d4f/, /9c6ab2463/]) assert.match(order.prompt, pattern);
  assert.match(order.prompt, /salvage/, "the edits are someone's work: save before clearing");
});

test("#2781 done-when 4: a DIRTY primary already AT origin/main is reported the tick the edit appears, before any update fails", () => {
  const [order] = primaryStaleOrders({ ...PRIMARY_CURRENT, dirty: ["package.json"] });
  assert.ok(order, "dirty alone is enough");
  assert.match(order.prompt, /package\.json/);
  assert.match(order.prompt, /0 commit\(s\) behind/);
});

test("#2781: a BEHIND primary that is clean is still a signal, and says to read the update's own output", () => {
  const [order] = primaryStaleOrders({ ...PRIMARY_CURRENT, sha: "1111111110000000", behind: 3 });
  assert.match(order.prompt, /No tracked path is dirty/);
  assert.match(order.prompt, /3 commit\(s\) behind/);
});

test("#2781: a primary CARRYING commits origin lacks is a signal too", () => {
  const [order] = primaryStaleOrders({ ...PRIMARY_CURRENT, sha: "2222222220000000", ahead: 2 });
  assert.match(order.prompt, /carrying 2 commit\(s\) origin lacks/);
});

test("#2781: a current primary, and an UNASKABLE one, emit nothing -- two different claims, asserted apart", () => {
  assert.deepEqual(primaryStaleOrders(PRIMARY_CURRENT), [], "looked at, and current");
  assert.deepEqual(primaryStaleOrders(null), [], "not asked (a linked worktree, CI): never a false alarm");
  assert.deepEqual(primaryStaleOrders(undefined), [], "omitted is the same claim as null");
});

test("#2781: the causeKey is stable while nothing changes and new when a merge lands or the dirty set changes", () => {
  const key = primaryStaleOrders(PRIMARY_DIRTY_BEHIND)[0].causeKey;
  assert.equal(primaryStaleOrders({ ...PRIMARY_DIRTY_BEHIND, dirty: [...PRIMARY_DIRTY_BEHIND.dirty].reverse() })[0].causeKey, key,
    "the reader's order is not a new question");
  assert.notEqual(primaryStaleOrders({ ...PRIMARY_DIRTY_BEHIND, originSha: "3333333330000000" })[0].causeKey, key, "another merge");
  assert.notEqual(primaryStaleOrders({ ...PRIMARY_DIRTY_BEHIND, dirty: ["one-more.mjs", ...PRIMARY_DIRTY_BEHIND.dirty] })[0].causeKey, key,
    "another edited file");
});

test("#2781: it is an ACTION cause (re-offered on the expiry), FINISH not START, and decide() routes it only when handed a drift", () => {
  assert.ok(CAUSES.includes("primary-stale"), "or worker-profile refuses it at run time");
  assert.ok(!JUDGMENT_CAUSES.includes("primary-stale"), "a judgment cause is never re-offered; a stale primary must be");
  assert.ok(!START_CAUSES.includes("primary-stale"), "a drain must not withhold it");
  assert.ok(decide({ prs: [], readyRows: [], primaryDrift: PRIMARY_DIRTY_BEHIND }).some((o) => o.cause === "primary-stale"));
  assert.deepEqual(decide({ prs: [], readyRows: [] }).filter((o) => o.cause === "primary-stale"), [], "not asked -> no order");
  assert.deepEqual(decide({ prs: [], readyRows: [], primaryDrift: PRIMARY_CURRENT }).filter((o) => o.cause === "primary-stale"), []);
});

test("#2781 done-when 2: every other order is headed with the stale sha and the count; the current primary's orders are untouched", () => {
  const orders = [{ cause: "host-units-stale", prompt: "run host:install" }, { cause: "primary-stale", prompt: "own text" }];
  const [other, own] = withStalePrimaryNotice(orders, PRIMARY_DIRTY_BEHIND);
  assert.match(other.prompt, /^\[THIS GATE IS RUNNING FROM A STALE PRIMARY: a5f407d4f, 41 commit\(s\) behind origin\/main 9c6ab2463/);
  assert.match(other.prompt, /run host:install$/, "the original text follows, unchanged");
  assert.equal(own.prompt, "own text", "primary-stale already says it");
  assert.deepEqual(withStalePrimaryNotice(orders, PRIMARY_CURRENT), orders, "current: not one byte changed");
  assert.deepEqual(withStalePrimaryNotice(orders, null), orders, "not asked: not one byte changed");
  assert.deepEqual(withStalePrimaryNotice(orders, { ...PRIMARY_CURRENT, dirty: ["x"] }), orders,
    "dirty but AT origin/main: the orders ARE current, so they are not bannered");
});

test("#2781 the tick READS the primary and WIRES it: main() reads it once, feeds decide, and banners the decided orders", () => {
  const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../work-gate.ts"), "utf8");
  assert.match(source, /primaryDrift = readPrimaryDriftNow\(\)/);
  assert.match(source, /const decideArgs = \{ primaryDrift,/);
  assert.match(source, /withStalePrimaryNotice\(decideAndTap\(decideArgs\), primaryDrift\)/, "the SAME reading banners the orders");
  assert.match(source, /const orders = decide\(args\);/, "and `decideAndTap` still calls `decide` with the object it was given");
});
