// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Importing anything from `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`, work-gate.ts:162), and this file never lets it run: every seam here is handed an injected `run` or reads the fake code host's world (A11-160, step 6: the readers that moved into the GitHub plugin's rows). Measured 2026-09-23 -- 173/173 pass with `gh` off `PATH` entirely and `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` unset, which is what makes this a verified claim rather than a hopeful one. Without it the acceptance job refuses the row's own declared command and verifies NOTHING (#2106 hit exactly that).
/** Orders for pull requests from their reviews and merge state: the action a verdict takes, a labelled session's refusal, a pipeline's review, and conflicts. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { comparablePrFiles } from "../../work-gate/vocabulary.ts";
import { reviewBlocked, pipelineCodeownerReviewMissing } from "../../work-gate/causes/pr-reviews.ts";
import { conflictedPrs, conflictStateOf, reviewStateOf, REVIEW_STATE } from "../../work-gate/pr-state.ts";
import { readPrs } from "../../work-gate/reads/read-memo-and-exit.ts";
import { CAUSES, START_CAUSES, JUDGMENT_CAUSES } from "../../failures/cause-declaration.ts";
import { performActions } from "../../work-gate/orders.ts";
import { greenUnheldPrNumbers as greenUnheldNumbers } from "../../work-gate/causes/pr-checks.ts";
import { mergeConflictOrders, reviewBlockedOrders } from "../../work-gate/pr-orders/pr-gate-readings.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { seedWorld, noGh, GREEN, HEAD, draft, ready, decide } from "./gate-builders-fixture.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { NumberedRow } from "./index.types.ts";
import type { ActionOrder, CauseWithOptionalAction, LabelledPullRequest, OptionalActionOrder } from "./pull-request-review-orders.types.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

test("a convinced verdict from a REVIEWER carries the ready-flip as an action", () => {
  const at = [{ body: "Review of #7 at `abc12345`, by `reviewer`: convinced." }];
  const [order] = decide({ prs: [draft(7, GREEN, at)], readyRows: [] }) as ActionOrder[];
  assert.equal(order.cause, "draft-convinced-not-ready");
  assert.deepEqual(order.action, { kind: "ready", pr: 7 },
    "the gate parsed this verdict already -- waking a session to re-read it is the turn being removed");
});

test("a verdict the opener did not attribute, or one the AUTHOR signed, still wakes a human", () => {
  const unattributed = [{ body: "Review of #7 at `abc12345`: convinced." }];
  const [anon] = decide({ prs: [draft(7, GREEN, unattributed)], readyRows: [] }) as CauseWithOptionalAction[];
  assert.equal(anon.cause, "draft-convinced-not-ready", "it is still the same cause");
  assert.equal(anon.action, undefined, "but the gate does not arm a draft on an unsigned verdict");

  const selfSigned = [{ body: "Review of #7 at `abc12345`, by `worker-judge`: convinced." }];
  const [own] = decide({ prs: [draft(7, GREEN, selfSigned)], readyRows: [] }) as OptionalActionOrder[];
  assert.equal(own.action, undefined, "an author cannot mark their own draft ready by reviewing it");
});

/**
 * An open draft pull request in the fake code host's world, for the gate to flip.
 * @param world the fake code host's world the pull request is put in
 */
const draftPull = (world: ReturnType<typeof seedWorld>) => {
  const number = 7;
  world.pulls.set(number, { number, body: "", headRefName: `agent/draft-${number}`, labels: [], isDraft: true, armed: false, merged: false, mergedAt: null, createdAt: "2026-10-01T00:00:00Z", comments: [] });
  return world.pulls.get(number)!;
};

test("performActions does the work and wakes nobody", () => {
  const world = seedWorld();
  const pull = draftPull(world);
  const lines: string[] = [];
  const orders = [{ session: "product-manager", cause: "draft-convinced-not-ready",
    action: { kind: "ready", pr: 7 } }];
  const { delivered, performed } = performActions(orders, noGh, (line: string) => { lines.push(line); });
  assert.equal(pull.isDraft, false, "the code host was asked to mark the pull request ready, and it is");
  assert.deepEqual(world.calls, ["readQueueEjection a11ign/a11ign#7", "markPullReady #7"], "it asks whether a person holds it (HEY-305), then makes the one call the session would have run");
  assert.equal(performed, 1);
  assert.deepEqual(delivered, [], "nothing left to deliver, so no session is woken for it");
  assert.match(lines.join(""), /DID ready pr-7/, "and the tick log says what the gate did on its own");
});

test("a FAILED action falls back to the session, and says why", () => {
  const world = seedWorld();
  const pull = draftPull(world);
  world.failures.set("markPullReady", new Error("gh: not authorised"));
  const lines: string[] = [];
  const orders = [{ session: "product-manager", cause: "draft-convinced-not-ready", prompt: "...",
    action: { kind: "ready", pr: 7 } }];
  const { delivered, performed } = performActions(orders, noGh, (line: string) => { lines.push(line); });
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
  assert.ok(decide({ prs: [drafted], readyRows: [], required: ["gate"] })
    .every((o) => o.cause !== "pr-review-blocked"), "a draft is the reviewer lane's, not this cause's");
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

const blockedOrders = (prs: unknown[]) => reviewBlockedOrders(reviewBlocked(prs, ["gate"]));

const OLD_HEAD = "0ldc0mm1t0000000000000000000000f";

test("#2283 done-when 1: a labelled REFUSED PR is ITS SESSION's order, keyed without a head (#3592: and a labelled AWAITING_REVIEW one is nobody's here)", () => {
  const orders = blockedOrders([labelled({ prNumber: 2301, session: "worker-9", decision: "REVIEW_REQUIRED" }),
    labelled({ prNumber: 2302, session: "worker-4", decision: "CHANGES_REQUESTED", refusedAt: HEAD })]);
  assert.deepEqual(orders.map((o) => [o.session, o.causeKey]), [
    ["worker-4", "worker-4/pr-review-blocked/pr-2302/REFUSED"]], "one order per labelled refusal, to its own session; the AWAITING_REVIEW one is its reviewer's");
  for (const order of orders) {
    assert.equal(order.cause, "pr-review-blocked");
    assert.ok(!order.causeKey.includes(HEAD), "the key names the state and never the head (#2084)");
  }
  const unlabelled = blockedOrders([ready(2301, "REVIEW_REQUIRED"), ready(2302, "CHANGES_REQUESTED")]);
  assert.deepEqual(unlabelled.map((o) => [o.session, o.causeKey]),
    [["product-manager", "product-manager/pr-review-blocked/2302:REFUSED"]]);
  const mixed = blockedOrders([labelled({ prNumber: 2301, session: "worker-9", decision: "CHANGES_REQUESTED", refusedAt: HEAD }), ready(2302, "CHANGES_REQUESTED")]);
  assert.deepEqual(mixed.map((o) => o.causeKey).toSorted(compareCodeUnits), [
    "product-manager/pr-review-blocked/2302:REFUSED", "worker-9/pr-review-blocked/pr-2301/REFUSED"]);
});

test("#2283 done-when 2: the product-manager set order does not list a labelled PR", () => {
  const orders = blockedOrders([labelled({ prNumber: 2301, session: "worker-9", decision: "CHANGES_REQUESTED", refusedAt: HEAD }),
    labelled({ prNumber: 2303, session: "worker-9", decision: "CHANGES_REQUESTED", refusedAt: HEAD }), ready(2304, "CHANGES_REQUESTED")]);
  const set = orders.filter((o) => o.session === "product-manager");
  assert.equal(set.length, 1);
  assert.match(set[0].prompt, /#2304\s+REFUSED/, "the unlabelled PR stays in the set");
  assert.doesNotMatch(set[0].prompt, /#2301|#2303/, "a labelled PR is its session's, not the queue reader's");
  assert.equal(set[0].causeKey, "product-manager/pr-review-blocked/2304:REFUSED");
});

test("#2283 done-when 3: a push to a labelled PR's head does not change its causeKey", () => {
  for (const [decision, refusedAt] of [["CHANGES_REQUESTED", HEAD], ["CHANGES_REQUESTED", undefined]] as const) assertHeadMoveKeepsCauseKey(decision, refusedAt);
});

function assertHeadMoveKeepsCauseKey(decision: string, refusedAt: string | undefined) {
  const before = blockedOrders([labelled({ prNumber: 2305, session: "worker-9", decision, refusedAt })]);
  const pushed = { ...labelled({ prNumber: 2305, session: "worker-9", decision, refusedAt }), headRefOid: "f".repeat(32) };
  const after = blockedOrders([pushed]);
  assert.equal(before.length, 1);
  assert.equal(before[0].causeKey, after[0].causeKey, `${decision}: the head moved and the state did not`);
}

/**
 * #2283: a labelled pull request in the two states the row routes. `ready()` plus a `session:` label and,
 * for a refusal, the review's own commit -- `reviews[].commit.oid`, the field `readPrs` asks for (#2365).
 * @param options the pull request's number, its session, its decision and its refusal
 * @param options.prNumber the pull request number
 * @param options.session the session its label names
 * @param options.decision the review decision GitHub reports
 * @param options.refusedAt the commit a refusal was written at, if any
 */
function labelled({ prNumber, session, decision, refusedAt }: LabelledPullRequest) {
  const pr = ready(prNumber, decision, [`session:${session}`]);
  if (refusedAt !== undefined) pr.reviews = [{ state: "CHANGES_REQUESTED", commit: { oid: refusedAt } }];
  return pr;
}

const at = (refusedAt?: string) => blockedOrders([labelled({ prNumber: 2306, session: "worker-9", decision: "CHANGES_REQUESTED", refusedAt })])[0].prompt;

test("#2283: a refusal's FIRST FACT is the review's commit against headRefOid, in all three readings", () => {
  const live = at(HEAD);
  assert.match(live.split("\n", 2)[1], /posted AT the current head `abc12345`.*live/, "at the head: the refusal stands");
  const stale = at(OLD_HEAD);
  assert.match(stale.split("\n", 2)[1], /posted at `0ldc0mm1` and the head is now `abc12345`.*STILL STANDS/,
    "at an older head: the author pushed after it and only a newer review lifts it");
  assert.match(stale, /reviewer-2306/, "and the remedy names the reviewer for that pull request");
  assert.match(at().split("\n", 2)[1], /names no commit/, "a payload that cannot say is not read as a match");
  assert.match(live, /rework is yours/);
});

test("#2283: an UNRECOGNISED decision stays at product-manager even on a labelled PR", () => {
  const orders = blockedOrders([labelled({ prNumber: 2307, session: "worker-9", decision: "A_STATE_GITHUB_HAS_NOT_SHIPPED_YET" })]);
  assert.deepEqual(orders.map((o) => [o.session, o.causeKey]),
    [["product-manager", "product-manager/pr-review-blocked/2307:UNRECOGNISED"]]);
});

test("#2283: through `decide`, a labelled REFUSED PR reaches its session with the reviewer named", () => {
  const orders = decide({ prs: [labelled({ prNumber: 2308, session: "worker-9", decision: "CHANGES_REQUESTED", refusedAt: HEAD })], readyRows: [], required: ["gate"] });
  assert.deepEqual(orders.filter((o) => o.cause === "pr-review-blocked").map((o) => [o.cause, o.session]), [["pr-review-blocked", "worker-9"]]);
  assert.match(orders.find((o) => o.cause === "pr-review-blocked")!.prompt, /rework is yours/);
});

test("#3592: through `decide`, a labelled AWAITING_REVIEW PR earns its session NO pr-review-blocked order -- the reviewer is the one ordered", () => {
  const orders = decide({ prs: [{ ...labelled({ prNumber: 2309, session: "worker-9", decision: "REVIEW_REQUIRED" }), reviews: [] }], readyRows: [], required: ["gate"] });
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
  for (const empty of ["", null]) assertEmptyDecisionIsNoDecision(empty);
  assert.equal(new Set(Object.values(REVIEW_STATE)).size, 6, "and the six are genuinely distinct");
});

function assertEmptyDecisionIsNoDecision(empty: string | null) {
  const reviewState = reviewStateOf(ready(1, empty));
  assert.equal(reviewState.code, REVIEW_STATE.NO_DECISION);
  assert.notEqual(reviewState.code, REVIEW_STATE.APPROVED);
  assert.match(reviewState.why, /#1968 state/);
}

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
  readPrs({ run: (commandArguments: string[]) => {
    calls.push(commandArguments);
    return "[]";
  } });
  assert.equal(calls.length, 1, "one call, or the fields stopped being free");
  const fields = new Set(String(calls[0][calls[0].indexOf("--json") + 1]).split(","));
  assert.ok(fields.has("mergeStateStatus"), "the conflict predicate reads this");
  assert.ok(fields.has("mergeable"), "and this");
  assert.ok(fields.has("reviewDecision"), "and the #2084 field is still there");
});

test("#2209 a CONFLICTING pull request is not one that should be merging; a merely blocked one still is", () => {
  const blocked = { ...ready(2, "REVIEW_REQUIRED"), mergeStateStatus: "BLOCKED", mergeable: "MERGEABLE" };
  assert.deepEqual(greenUnheldNumbers([conflicted(1), blocked], ["gate"]), [2],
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
  assert.deepEqual(conflictedPrs([both], ["gate"]).map((p: NumberedRow) => p.number), [9]);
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
  assert.deepEqual(greenUnheldNumbers([absent, unknown], ["gate"]), [4, 6]);
  assert.deepEqual(conflictedPrs([absent, unknown], ["gate"]), []);
});

test("#2209 pr-green-unarmed keeps saying what it said for the state it was built for", () => {
  const mergeable = { ...ready(8, "APPROVED"), mergeStateStatus: "CLEAN", mergeable: "MERGEABLE" };
  assert.deepEqual(greenUnheldNumbers([mergeable], ["gate"]), [8]);
  const orders = decide({ prs: [mergeable], readyRows: [], required: ["gate"], unarmed: [8] });
  assert.deepEqual(orders.map((o) => o.cause), ["pr-green-unarmed"]);
});
