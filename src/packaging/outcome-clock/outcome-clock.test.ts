/**
 * The outcome clock: every open pull request and every claimed row has an age since it opened, and only a merge or a close stops it; no state exempts it.
 * The host file and the project are set before `org-health.ts` is imported, since the tool resolves the fixture project at import.
 * The gate run as a process is in `outcome-clock.e2e.test.ts`.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { answerNoLabJobs, standInRecordedProject } from "./outcome-clock-project.test.support.ts";
import type { ClaimMoves } from "../../work-gate/claim-stall-tick/claim-row-readings.types.ts";
import type { ClockShape, HeldRowOptions, NamedLabel, PrWait } from "./outcome-clock.types.ts";

standInRecordedProject("outcome-clock-project-");
after(answerNoLabJobs());
const orgHealth = await import("../../org-health.ts");
const { OVERDUE_PR_MINUTES, OVERDUE_ROW_MINUTES, SIGNALS } = await import("../../org-health/thresholds.ts");
const { STALL_REASON } = await import("../../work-gate/pr-orders/pr-gate-readings.ts");
const { WAIT_FIELDS } = await import("../../claims/idle-claimant.ts");
const { needsHolderAgents, OVERDUE_IDLE_CLAIM_MINUTES, IDLE_CLAIM_REASON } = await import("../../work-gate/org-health/outcome-clock-facts.ts");
const { claimRecordComment } = await import("../../row-claim-program.ts");

const MINUTE_MS = 60_000;
const NOW = Date.parse("2026-10-04T16:00:00Z");
/** The PR bound as a literal, not the exported constant: a test built from the constant would move with it. */
const PR_BOUND_MS = 100 * MINUTE_MS;
/** The row bound as a literal, not the exported constant: a test built from the constant would move with it. */
const ROW_BOUND_MS = 135 * MINUTE_MS;
/** The idle-claim bound as a literal, not the exported constant: a test built from the constant would move with it. */
const IDLE_BOUND_MS = 80 * MINUTE_MS;

const HEAD = "0123456789abcdef0123456789abcdef01234567";
const GREEN = [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }];
const iso = (ms: number) => new Date(ms).toISOString();
const label = (...names: string[]) => names.map((name) => ({ name }));
const BOT = { login: "a11ign-ai-workers" };

/**
 * A claim record as the REAL writer words it (`row-claim.ts`'s `claimRecordComment`), so the reader is tested against the writer and not a copy of it.
 * @param session the worker session the claim names
 * @param at when the claim was made, in epoch milliseconds
 */
const claimComment = (session: string, at: number) => ({ body: claimRecordComment({ session, branch: `agent/x-${session}`, worktree: `../wt-${session}` }),
  createdAt: iso(at), author: BOT });

const base = { isDraft: false, statusCheckRollup: GREEN, headRefOid: HEAD, labels: label("session:worker-9"), reviews: [] as unknown[] };

const STANDING = [{ label: "ceo", status: "done" }, { label: "orchestrator", status: "done" }];
const listing = (worker: string, status: string) => [...STANDING, { label: worker, status }];
const NOTHING_DONE = (claimedAt: number): ClaimMoves => ({ claimedAt, comment: null, commit: null, push: null, openPrs: [], mergedAt: null });
/**
 * A claimed row of `number`, held by `worker-<number>`, claimed `age` ago, its `status` in herdr and its `moves` over the untouched ones.
 * @param number the row's issue number
 * @param age how long ago the row was claimed, in milliseconds
 * @param options the row's body, holder, herdr status, moves and other herdr instances
 * @param options.status the holder's status in herdr
 * @param options.body the row's body text
 * @param options.moves the claim-stall tick's moves to set over the untouched ones
 * @param options.holder the session that holds the row
 * @param options.others herdr instances that are not the holder
 */
function heldRow(number: number, age: number, { status = "idle", body = "", moves = {}, holder = `worker-${number}`, others = [] }: HeldRowOptions = {}) {
  const claimedAt = NOW - age;
  return { rows: [{ number, body, labels: label("in-progress", `session:${holder}`) }], comments: [{ number, comments: [claimComment(holder, claimedAt)] }],
    holders: { moves: new Map([[number, { ...NOTHING_DONE(claimedAt), ...moves }]]), agents: [...listing(holder, status).filter((a, i, all) => all.findIndex((b) => b.label === a.label) === i), ...others] } };
}
const PAST_NOT_BEFORE = "## When\nNot-before: 2026-10-04T10:00:00Z\n";
/**
 * Each shape is built through the real classifier and fact readers, so a fixture is the state the gate sees and not a hand-written reason.
 * A row shape's comment is the claim's own minute, since the idle reading counts 80 minutes from the last move and a later comment would move the shape past its bound.
 */
const SHAPES: ClockShape[] = [
  { name: "#3406: an APPROVED DRAFT with no stamp, which nobody was told to mark ready (about 2 h 15 min)", boundMs: PR_BOUND_MS, kind: "pr", reason: STALL_REASON.AWAITING_AUTHOR_DRAFT,
    at: (age) => ({ prs: [{ ...base, number: 3406, isDraft: true, reviewDecision: "APPROVED", createdAt: iso(NOW - age), comments: [] }] }) },
  { name: "#3460: a test pinned to main's hashes, EJECTED by the queue and RE-QUEUED by auto-arm, the bot commenting every few minutes", boundMs: PR_BOUND_MS, kind: "pr",
    reason: STALL_REASON.EJECTED,
    at: (age) => ({ prs: [{ ...base, number: 3460, armed: false, ejection: { removedAt: iso(NOW - 5 * MINUTE_MS), runId: 1, failingTests: ["pinned-to-main-hashes.test.ts"] },
      createdAt: iso(NOW - age), comments: [{ createdAt: iso(NOW - MINUTE_MS), author: BOT }] }] }) },
  { name: "agent-org #149: a cross-repo hold whose condition came true, 40 minutes of it, the hold itself the last thing anyone touched", boundMs: PR_BOUND_MS, kind: "pr",
    reason: STALL_REASON.HELD_ON_PURPOSE,
    at: (age) => ({ prs: [{ ...base, number: 149, labels: label("session:worker-149", "hold:ceo"), createdAt: iso(NOW - age),
      comments: [{ createdAt: iso(NOW - MINUTE_MS), author: BOT }] }] }) },
  { name: "#3465: the stall alarm itself deferred behind a busy ceo -- the clock sees the ROW waiting on it, the claimant commenting all the while", boundMs: ROW_BOUND_MS,
    kind: "row", reason: "claimed",
    at: (age) => ({ rows: [{ number: 3465, labels: label("in-progress", "session:worker-3465") }],
      comments: [{ number: 3465, comments: [claimComment("worker-3465", NOW - age), { body: "still on it", createdAt: iso(NOW - MINUTE_MS), author: BOT }] }] }) },
  { name: "#3472: a DEPENDABOT PR, approved, clean, ready and UNARMED for 1.5 h with no gate order of any kind -- a bot author is in the population like any other",
    boundMs: PR_BOUND_MS, kind: "pr", reason: STALL_REASON.UNARMED,
    at: (age) => ({ prs: [{ ...base, number: 3472, labels: [], author: { login: "app/dependabot", is_bot: true }, headRefName: "dependabot/npm_and_yarn/x-1.2.3",
      reviewDecision: "APPROVED", mergeStateStatus: "CLEAN", armed: false, createdAt: iso(NOW - age), comments: [] }] }) },
  { name: "#3131: a claimed row, no pull request, its worker IDLE on a `Not-before` that is in the PAST (it waited for a rebuild that never ran, 17 h)", boundMs: IDLE_BOUND_MS,
    kind: "row", reason: IDLE_CLAIM_REASON.WAIT_PREMISE_GONE,
    at: (age) => heldRow(3131, age, { body: PAST_NOT_BEFORE, moves: { comment: NOW - age } }) },
  { name: "#3495: a claim that NEVER STARTED -- no commit, no push, no comment, no pull request, its worker idle", boundMs: IDLE_BOUND_MS, kind: "row",
    reason: IDLE_CLAIM_REASON.NEVER_STARTED, at: (age) => heldRow(3495, age) },
];

test("the bounds are the measurement's: 100 min for a PR (3 x 33.7) and 135 min for a claimed row (3 x 44.5), and the 180-minute net is GONE", () => {
  assert.equal(OVERDUE_PR_MINUTES, 100, "3 x the 33.7 min median of 289 a11ign/a11ign PRs merged 2026-09-27..10-04; the measurement is beside the constant");
  assert.equal(OVERDUE_ROW_MINUTES, 135, "3 x the 44.5 min median of 282 rows closed 2026-10-01..10-04, newest claim record to close");
  assert.equal(SIGNALS.OVERDUE, "overdue");
  assert.equal("PR_NOT_PROGRESSING_MINUTES" in orgHealth, false, "done-when 5: the 180-minute constant is deleted, not left beside the clock");
  assert.equal("REASONS_THAT_ARE_NOT_A_STALL" in orgHealth, false, "done-when 5: the exemption is deleted, not left beside the clock");
});

test("THE SEVEN SHAPES ARE THE SET: a PR shape and a row shape are both here, and an emptiness above would be caught by this count", () => {
  assert.equal(SHAPES.length, 7);
  assert.deepEqual(SHAPES.map((s) => s.kind).toSorted(compareCodeUnits), ["pr", "pr", "pr", "pr", "row", "row", "row"]);
  assert.deepEqual(SHAPES.filter((s) => s.kind === "row").map((s) => s.reason).toSorted(compareCodeUnits), ["claimed", IDLE_CLAIM_REASON.NEVER_STARTED, IDLE_CLAIM_REASON.WAIT_PREMISE_GONE].toSorted(compareCodeUnits));
  assert.deepEqual(SHAPES.filter((s) => s.boundMs === IDLE_BOUND_MS).map((s) => s.reason).toSorted(compareCodeUnits), [IDLE_CLAIM_REASON.NEVER_STARTED, IDLE_CLAIM_REASON.WAIT_PREMISE_GONE].toSorted(compareCodeUnits),
    "#3569: the two shapes of #193 are the ones raised at their OWN bound, and the other five keep their kind's");
});

test("THE MEASURED IDLE BOUND is 80 minutes (p95 77.0 of claim-to-first-commit, plus one tick), BELOW the 135-minute row bound", () => {
  assert.equal(OVERDUE_IDLE_CLAIM_MINUTES, 80, "77.0 min is the p95 of 33 rows' claim to first commit; the measurement is beside the constant");
  assert.ok(OVERDUE_IDLE_CLAIM_MINUTES < OVERDUE_ROW_MINUTES);
});

/** A pull request the holder owns, as the tick's moves carry it: ready, checks done, a review required, nothing on it. */
const QUIET_PR = { number: 77, createdAt: iso(NOW - 30 * MINUTE_MS), labels: [] as NamedLabel[], reviewDecision: "REVIEW_REQUIRED", checksPending: false };
const WAITS_ON_PR: Record<string, PrWait> = {
  "review-requested": { pr: QUIET_PR, others: [{ label: "reviewer-77", status: "working" }] },
  "checks-pending": { pr: { ...QUIET_PR, checksPending: true } },
  "review-approved": { pr: { ...QUIET_PR, reviewDecision: "APPROVED" } },
  "awaiting-evidence": { pr: { ...QUIET_PR, labels: label("awaiting-evidence") } },
  "pr-held": { pr: { ...QUIET_PR, labels: label("hold:worker-8") } },
};

test("#3569 (a) THE SET: every pull-request kind the idle reading knows has a case here, so a kind added without one is red", () => {
  const prKinds = Object.entries(WAIT_FIELDS).filter(([, f]) => f.on === "pr").map(([kind]) => kind).toSorted(compareCodeUnits);
  assert.deepEqual(Object.keys(WAITS_ON_PR).toSorted(compareCodeUnits), prKinds);
  assert.ok(prKinds.length >= 5, "the population is not empty, so the loop above ran");
});

test("`needsHolderAgents` is false for no claimed row, a moving one and a merged one, and true for an untouched one past the idle bound, a PR-owned one included (#3569)", () => {
  const held = heldRow(3495, 100 * MINUTE_MS);
  assert.equal(needsHolderAgents(held.rows, held.holders.moves, NOW), true);
  assert.equal(needsHolderAgents([{ number: 1, labels: label("ready") }], held.holders.moves, NOW), false);
  assert.equal(needsHolderAgents(held.rows, null, NOW), false);
  assert.equal(needsHolderAgents(held.rows, heldRow(3495, 100 * MINUTE_MS, { moves: { mergedAt: NOW - MINUTE_MS } }).holders.moves, NOW), false);
  assert.equal(needsHolderAgents(held.rows, heldRow(3495, 100 * MINUTE_MS, { moves: { openPrs: [QUIET_PR] } }).holders.moves, NOW), true, "an owned pull request needs the listing now");
});
