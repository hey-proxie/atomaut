// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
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
import { forgetActivation } from "../../plugins/active.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { MAX_ROW_ORDERS_PER_TICK } from "../../work-gate/vocabulary.ts";
import { refusedReadCount, SHARED_OUTAGE_READS, sharedReadOutage, markOutageReads } from "../../work-gate/tick/tick-decisions-and-flags.ts";
import { checksSettledGreen } from "../../work-gate/pr-state.ts";
import { readPrs, EXIT } from "../../work-gate/reads/read-memo-and-exit.ts";
import { readReadyRows } from "../../work-gate/reads.ts";
import { CAUSES } from "../../failures/cause-declaration.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { deliver } from "../../wake/fyi-queue.ts";
import { MAX_DELIVERIES } from "../../wake/fyi-delivery-and-limits.ts";
import { escalateStuck } from "../../wake/merge-queue-wait.ts";
import { connectionOf } from "../row-state/rows-by-label-fixtures.ts";
import { seedWorld, noGh, GREEN, RED, PENDING, draft, decide } from "../work-gate/gate-builders-fixture.ts";
import type { DecidedOrder, OrderedCause, OrderSession, OrderSubject, PrComment, RoutedOrder, SubjectAndSession } from "../work-gate/index.types.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

/**
 * `decide` over one green draft that carries these comments, and no ready rows.
 * @param n the PR number of the draft
 * @param comments the comments on the draft
 */
function decideReviewedDraft(n: number, comments: PrComment[]) {
  return decide({ prs: [draft(n, GREEN, comments)], readyRows: [] });
}

test("#912: a settled green draft with no verdict wakes its parity reviewer -- and nothing else does", () => {
  const orders = decide({ prs: [draft(1, GREEN), draft(2, GREEN)], readyRows: [] });
  assert.deepEqual(orders.map((o) => o.session), ["reviewer-1", "reviewer-2"],
    "PR n's reviewer is `reviewer-<n>` (#2401); the odd/even split is retired");
  assert.equal(orders[0].cause, "draft-awaiting-verdict");
  assert.ok(CAUSES.includes(orders[0].cause), "every emitted cause is declared in CAUSES");

  const red = decide({ prs: [draft(3, RED)], readyRows: [] });
  assert.deepEqual(red.map((o) => o.cause), ["pr-checks-failing"], "a red draft is its author's to fix");
  assert.ok(red.every((o) => !o.session.startsWith("reviewer")), "and no reviewer is spent on a red head");

  assert.equal(decide({ prs: [draft(5, PENDING)], readyRows: [] }).length, 0, "a pending draft wakes nobody");
  assert.equal(checksSettledGreen(PENDING), null, "pending is neither, and says so");
  assert.equal(checksSettledGreen([]), null, "no checks at all is neither");
  assert.equal(checksSettledGreen(GREEN), true);
  assert.equal(checksSettledGreen(RED), false);

  assert.equal(decide({ prs: [{ ...draft(11, GREEN), isDraft: false }], readyRows: [] }).length, 1);
});

test("#912: a verdict settles its own head and no other", () => {
  const settled = decideReviewedDraft(7, [{ body: "Review of #7 at `abc12345`, by `reviewer`: convinced." }]);
  assert.deepEqual(settled.map((o: OrderedCause) => o.cause), ["draft-convinced-not-ready"],
    "a verdict at THIS head settles the REVIEW, and hands the draft on to be promoted");
  assert.ok(settled.every((o: OrderSession) => !o.session.startsWith("reviewer")),
    "no reviewer may be re-woken for a head they have already answered");

  const stale = [{ body: "Review of #9 at `deadbeef`, by `reviewer`: convinced." }];
  assert.equal(decide({ prs: [draft(9, GREEN, stale)], readyRows: [] }).length, 1,
    "a verdict at a PREVIOUS head does not settle the current one");

  const answered = decideReviewedDraft(13, [{ body: "Review of #13 at `abc12345`, by `reviewer`: UNCONVINCED" }]);
  assert.deepEqual(answered.map((o: OrderedCause) => o.cause), ["verdict-not-convinced"],
    "a refusal is the author's to answer -- it is not nothing, which is how #1630 stalled");
  assert.ok(answered.every((o: OrderSession) => !o.session.startsWith("reviewer")),
    "and the reviewer who refused is not asked again");
});

test("#2001: a NOT CONVINCED verdict is routed by the PR's own session label, causeKey included", () => {
  const refused = [{ body: "Review of #13 at `abc12345`, by `reviewer`: not convinced." }];
  const owned = { ...draft(13, GREEN, refused), labels: [{ name: "session:worker-tooling" }] };
  const [order] = decide({ prs: [owned], readyRows: [] }) as DecidedOrder[];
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
  const [order] = decide({ prs: [draft(13, GREEN, refused)], readyRows: [] }) as RoutedOrder[];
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
  ({ number: n, labels: [{ name: "ready" }, ...extra.map((label) => ({ name: label }))] });

const offered = (rows: unknown[]) =>
  decide({ prs: [], readyRows: rows })
    .filter((o: OrderedCause) => o.cause === "ready-row-unclaimed")
    .map((o: OrderSubject) => o.subject);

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
    .filter((o: OrderedCause) => o.cause === "ready-row-unclaimed");
  assert.deepEqual(orders.map((o: SubjectAndSession) => [o.subject, o.session]),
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

/** A read whose `gh` call was refused: it exits non-zero with empty stdout. */
const refusing = () => { throw new Error("gh exited non-zero with empty stdout"); };

test("#1286: a refused read returns null, an empty one returns [] -- and they are not the same", () => {
  assert.equal(readPrs({ run: refusing }), null, "a refused PR read is null, NEVER [] -- [] reads as an empty queue");
  assert.equal(readReadyRows(refusing), null, "a refused Ready read is null, NEVER []");

  assert.deepEqual(readPrs({ run: () => "[]" }), [], "an empty queue is [] and means quiet");
  assert.deepEqual(readReadyRows(() => connectionOf([])), []);

  assert.equal(readPrs({ run: () => '{"message":"Bad credentials"}' }), null);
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
  const { stuck, outaged } = deliver(CAPPED_CAUSES, { agents: [], roster: [] }, { counts: bothAtCap() });
  assert.equal(stuck.length, 2, "TODAY's shape: every capped cause is its own stuck entry");
  assert.deepEqual(outaged, [], "nothing here recognises them as sharing one cause");

  const world = seedWorld();
  for (const number of [101, 102]) world.rows.set(number, fakeRow(world, number));
  const labelled = escalateStuck(stuck, { run: noGh, log: () => {} });
  assert.deepEqual(labelled, [101, 102], "TWO rows labelled answer:ceo for what may be one shared outage");
  assert.deepEqual(world.rows.values().map((row) => row.labels).toArray(), [["answer:ceo"], ["answer:ceo"]]);
});

test("#2685 AFTER: work-gate's shared-outage reading collapses the SAME two causes to ONE signal", () => {
  const outageNow = sharedReadOutage(refusedReadCount([null, [], null, null]));
  assert.equal(outageNow, true, "three of four reads refused the same tick is GitHub's own outage, not one lane's");

  const { stuck, outaged } = deliver(markOutageReads(CAPPED_CAUSES, { outage: outageNow }), { agents: [], roster: [] }, { counts: bothAtCap() });
  assert.deepEqual(stuck, [], "NEITHER cause reaches escalateStuck's input -- the fix this row is about");
  assert.deepEqual(outaged, CAPPED_CAUSES.map((o) => o.causeKey), "named together, as ONE outage");

  const world = seedWorld();
  for (const number of [101, 102]) world.rows.set(number, fakeRow(world, number));
  const labelled = escalateStuck(stuck, { run: noGh, log: () => {} });
  assert.deepEqual(labelled, [], "ZERO rows labelled -- collapsed to one outage signal, not two stuck rows");
  assert.deepEqual(world.rows.values().map((row) => row.labels).toArray(), [[], []], "no label was even attempted for either row");
});
