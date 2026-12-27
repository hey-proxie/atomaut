/** `stalledPrFacts` takes `{ now }` and nothing else, so it cannot call `gh`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { stallReasonOf, STALL_REASON } from "../../work-gate/pr-orders/pr-gate-readings.ts";
import { hungCheckOf } from "../../work-gate/pr-orders/pr-gate-readings.ts";
import type { Cell } from "./pr-stall-reason.types.ts";

const REQUIRED = ["gate"];
const HEAD = "0123456789abcdef0123456789abcdef01234567";

const DRAFT = [true, false];
const MERGE_STATES = ["CLEAN", "DIRTY", "BLOCKED", "BEHIND", "UNSTABLE", "UNKNOWN", undefined];
const CHECKS = ["none", "pending", "green", "red"] as const;
const REVIEWS = ["APPROVED", "REVIEW_REQUIRED", "CHANGES_REQUESTED", "", undefined];
const HOLDS = [[], ["hold:ceo"]];
const ARMED = [true, false];
const OWNERS = [["session:worker-9"], []];

const ROLLUPS = {
  none: [],
  pending: [{ name: "gate", status: "IN_PROGRESS", conclusion: "" }],
  green: [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }],
  red: [{ name: "gate", status: "COMPLETED", conclusion: "FAILURE" }],
};

/**
 * Builds a pull request for one cell of the cross product.
 * An undefined `mergeStateStatus` or `reviewDecision` is left unwritten: `reviewStateOf` keys on `Object.hasOwn`, and `conflictStateOf` on the type.
 * @param cell the cell's dimensions
 * @param prNumber the pull request number, also the number in its head branch name
 */
function pr(cell: Omit<Cell, "pr">, prNumber: number): Record<string, unknown> {
  const out: Record<string, unknown> = { number: prNumber, isDraft: cell.isDraft, headRefOid: HEAD, headRefName: `agent/x-${prNumber}`,
    statusCheckRollup: ROLLUPS[cell.checks], armed: cell.armed,
    labels: [...(cell.labelled ? OWNERS[0] : OWNERS[1]), ...(cell.held ? HOLDS[1] : HOLDS[0])].map((name) => ({ name })) };
  if (cell.mergeState !== undefined) out.mergeStateStatus = cell.mergeState;
  if (cell.review !== undefined) out.reviewDecision = cell.review;
  return out;
}

/**
 * The cross product of the dimensions, flattened one dimension at a time so no loop nests past `max-depth`.
 * @param dimensions the value lists, one per dimension
 */
function crossProduct(dimensions: unknown[][]): unknown[][] {
  let rows: unknown[][] = [[]];
  for (const values of dimensions) rows = rows.flatMap((row) => values.map((v) => [...row, v]));
  return rows;
}

const CELLS: Cell[] = crossProduct([DRAFT, MERGE_STATES, CHECKS as unknown as unknown[], REVIEWS, HOLDS, ARMED, OWNERS])
  .map(([isDraft, mergeState, checks, review, hold, armed, owner], index) => {
    const cell = { isDraft, mergeState, checks, review, held: (hold as string[]).length > 0, armed, labelled: (owner as string[]).length > 0 } as Omit<Cell, "pr">;
    return { ...cell, pr: pr(cell, index + 1) };
  });

const REASONS: string[] = Object.values(STALL_REASON);
test("#2968 the population is the whole cross product, and it is not empty", () => {
  const size = DRAFT.length * MERGE_STATES.length * CHECKS.length * REVIEWS.length * HOLDS.length * ARMED.length * OWNERS.length;
  assert.equal(size, 2240, "the domain: 2 x 7 x 4 x 5 x 2 x 2 x 2");
  assert.equal(CELLS.length, size, "every cell was built; a loop that skipped one would pass every assertion below");
  assert.equal(STALL_REASON.PROGRESSING, "progressing");
  assert.equal(REASONS.length, 9, "the seven answers #2968 names, `ejected` (#3019) and `hung-check` (#3120)");
});

test("#2968 the reasons follow the domain, cell by cell (an oracle written from the row, not from the code)", () => {
  for (const cell of CELLS) {
    const reason = stallReasonOf(cell.pr, REQUIRED);
    if (cell.held) assert.equal(reason, STALL_REASON.HELD_ON_PURPOSE, "a hold label is somebody's decision");
    else if (cell.checks === "red") assert.equal(reason, STALL_REASON.RED, "a red PR is `pr-checks-failing`'s subject, conflicted or not (#2209)");
    else if (cell.mergeState === "DIRTY") assert.equal(reason, STALL_REASON.CONFLICTED, "a conflict is code work, whatever CI did");
    else if (cell.checks === "none" || cell.checks === "pending") assert.equal(reason, STALL_REASON.PROGRESSING, "nothing has settled");
    else if (cell.isDraft) assert.equal(reason, STALL_REASON.AWAITING_AUTHOR_DRAFT);
    else if (cell.review === "REVIEW_REQUIRED" || cell.review === "CHANGES_REQUESTED") assert.equal(reason, STALL_REASON.AWAITING_REVIEW);
    else assert.equal(reason, cell.armed ? STALL_REASON.PROGRESSING : STALL_REASON.UNARMED);
  }
});

test("#2968 an UNREAD arming or review decision is never an accusation", () => {
  const green = { number: 3, isDraft: false, mergeStateStatus: "CLEAN", statusCheckRollup: ROLLUPS.green, labels: [] };
  assert.equal(stallReasonOf(green, REQUIRED), STALL_REASON.PROGRESSING, "no `armed`, no `reviewDecision`: the gate did not ask");
  assert.equal(stallReasonOf({ ...green, armed: false }, REQUIRED), STALL_REASON.UNARMED);
});

const STARTED = "2026-10-03T01:14:06Z";
const AT = (iso: string) => Date.parse(iso);
/** The clock every hung-check case passes in as `now`, because the classifier is pure and no case reads the wall clock. */
const HUNG_NOW = AT("2026-10-03T05:15:00Z");
const gate = (over: Record<string, unknown> = {}) => ({ name: "gate", status: "IN_PROGRESS", conclusion: "", startedAt: STARTED,
  detailsUrl: "https://github.com/a11ign/agent-org/actions/runs/37085299585/job/1", ...over });
const arm = { name: "arm", status: "COMPLETED", conclusion: "SUCCESS", startedAt: STARTED };
/**
 * #83's shape: non-draft, no labels, `REVIEW_REQUIRED`, `gate` still running, `arm` settled.
 * A check running for hours on such a PR is `hung-check`, not `progressing`.
 */
const PR_83 = { number: 83, isDraft: false, reviewDecision: "REVIEW_REQUIRED", headRefOid: HEAD, labels: [], statusCheckRollup: [gate(), arm] };

test("#3120 (5c, NEGATIVE) the same check COMPLETED is not hung, whatever it concluded or however long ago it started", () => {
  assert.equal(stallReasonOf({ ...PR_83, statusCheckRollup: [gate({ status: "COMPLETED", conclusion: "SUCCESS" }), arm] }, REQUIRED, HUNG_NOW), STALL_REASON.AWAITING_REVIEW,
    "settled green on a REVIEW_REQUIRED PR is `awaiting-review`, its own cause's subject");
  assert.equal(stallReasonOf({ ...PR_83, statusCheckRollup: [gate({ status: "COMPLETED", conclusion: "FAILURE" }), arm] }, REQUIRED, HUNG_NOW), STALL_REASON.RED);
});

test("#3120 (5d, NEGATIVE) an older, superseded run of the same name still running beside a newer settled one does not count", () => {
  const newer = gate({ status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-10-03T05:00:00Z", completedAt: "2026-10-03T05:03:00Z" });
  const pr = { ...PR_83, reviewDecision: "APPROVED", armed: true, statusCheckRollup: [gate(), newer, arm] };
  assert.equal(hungCheckOf(pr, REQUIRED, HUNG_NOW), null);
  assert.equal(stallReasonOf(pr, REQUIRED, HUNG_NOW), STALL_REASON.PROGRESSING);
});

test("#3120 a check with no readable `startedAt`, or a NON-blocking one, is never accused", () => {
  for (const startedAt of [undefined, "", "not a date"]) {
    assert.equal(stallReasonOf({ ...PR_83, statusCheckRollup: [gate({ startedAt }), arm] }, REQUIRED, HUNG_NOW), STALL_REASON.PROGRESSING, `startedAt ${JSON.stringify(startedAt)}: absent is not an age`);
  }
  const optional = { ...PR_83, statusCheckRollup: [gate({ name: "lint-extra" }), { ...arm, name: "gate" }] };
  assert.equal(stallReasonOf(optional, REQUIRED, HUNG_NOW), STALL_REASON.AWAITING_REVIEW, "only a required check can hold the PR, so only one is aged");
  assert.equal(stallReasonOf({ ...PR_83, statusCheckRollup: [gate({ status: "QUEUED" }), arm] }, REQUIRED, HUNG_NOW), STALL_REASON.HUNG_CHECK, "queued for an hour is as stuck as running");
});

test("#3120 (5f) the green, armed, clean PR is still `progressing`, and a PR whose CI never started stays `progressing` too", () => {
  const clean = { number: 1, isDraft: false, mergeStateStatus: "CLEAN", reviewDecision: "APPROVED", armed: true, statusCheckRollup: ROLLUPS.green, labels: [{ name: "session:worker-1" }] };
  assert.equal(stallReasonOf(clean, REQUIRED, HUNG_NOW), STALL_REASON.PROGRESSING);
  assert.equal(stallReasonOf({ ...clean, statusCheckRollup: [] }, REQUIRED, HUNG_NOW), STALL_REASON.PROGRESSING, "no check, no `startedAt` to age: not this reason's");
});
