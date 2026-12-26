// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Pure: `decide` and `partitionUnclaimed` over in-memory rows, pull requests and an injected roster; nothing here reads GitHub (A11-160 step 6: the readers' tests run on the fake code host's rows).
/**
 * The work gate under holds, on a11ign's own checkout: a red check that can block the merge wakes its session, a hold answers a red pull request only from its own holder (#2993, #2935), and a held pull request at the cap is escalated or not as its holder warrants (#2400).
 */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { SKIP_FIXTURE, decide } from "./work-gate-readers-fixture.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { blockingChecks } from "../../work-gate/pr-state.ts";
import { HOLD_RED_JOBS } from "../../work-gate/pr-orders/pr-gate-readings.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { deliver } from "../../wake/fyi-queue.ts";
import { escalateStuck } from "../../wake/merge-queue-wait.ts";
import { MAX_DELIVERIES } from "../../wake/fyi-delivery-and-limits.ts";
import type { FailingChecksOrder, OrderCause, RedCheckOrder, RedCheckPromptOrder, RowLabelsReader } from "./work-gate-red-checks.types.ts";
beforeEach(() => forgetRefusedReads());
afterEach(() => forgetActivation());

/**
 * The check runs of a pull request, from `[name, conclusion]` pairs, as GitHub's rollup reports them.
 * @param entries the check runs to build, each a name and its conclusion
 */
const rollupOf = (entries: [string, string][]) => entries.map(([name, conclusion]) => ({
  __typename: "CheckRun", name, status: "COMPLETED", conclusion,
}));


test("a red check that CAN block the merge still wakes its session", { skip: SKIP_FIXTURE }, () => {
  const pr = { number: 1650, isDraft: false, isCrossRepository: false, headRefOid: "deadbeefcafe0000", author: { login: "x" },
    labels: [{ name: "session:worker-capture" }], comments: [],
    statusCheckRollup: rollupOf([["gate", "FAILURE"], ["sweep", "SUCCESS"]]) };
  const [order] = decide({ prs: [pr], readyRows: [], required: ["gate"] }) as RedCheckOrder[];
  assert.equal(order.cause, "pr-checks-failing");
  assert.equal(order.session, "worker-capture", "and it goes to the session named on the PR");
});

test("#2538 the pr-checks-failing order keeps its (a)/(b)/(c) triage and drops the tail the preamble already says", { skip: SKIP_FIXTURE }, () => {
  const pr = { number: 1650, isDraft: false, isCrossRepository: false, headRefOid: "deadbeefcafe0000", author: { login: "x" },
    labels: [{ name: "session:worker-capture" }], comments: [],
    statusCheckRollup: rollupOf([["gate", "FAILURE"]]) };
  const [order] = decide({ prs: [pr], readyRows: [], required: ["gate"] }) as RedCheckPromptOrder[];
  for (const kept of ["(a) a real defect on your branch", "(b) a run that tested a `main` since fixed", "(c) a check that could not ASK"]) {
    assert.ok(order.prompt.includes(kept), `the triage is useful and stays: ${kept}`);
  }
  assert.ok(order.prompt.endsWith("Read the failing job to see which."), "and the order now ends where the triage does");
  assert.doesNotMatch(order.prompt, /nobody answers|not yours to fix/, "the closing 'say so on the PR' repeated the preamble");
});

test("an UNREADABLE required set counts every check, exactly as before it existed", { skip: SKIP_FIXTURE }, () => {
  const pr = { number: 1750, isDraft: false, isCrossRepository: false, headRefOid: "7a9d8340aaaaaaaa", author: { login: "x" },
    labels: [{ name: "session:worker-capture" }], comments: [],
    statusCheckRollup: rollupOf([["gate", "SUCCESS"], ["sweep", "FAILURE"]]) };
  const orders = decide({ prs: [pr], readyRows: [] });
  assert.equal(orders.length, 1, "fail OPEN: an unreadable required set must never silence a red PR");
  assert.deepEqual(blockingChecks([{ name: "sweep" }], null), [{ name: "sweep" }],
    "null considers everything");
  assert.deepEqual(blockingChecks([{ name: "sweep" }, { name: "gate" }], ["gate"]), [{ name: "gate" }]);
});


/**
 * A pull request whose required `gate` was CANCELLED by a superseding run; a cancelled check gives no verdict while that run is still going.
 * @param live the replacement run's check fields, such as its status and conclusion
 */
const cancelledGateWhile = (live: Record<string, unknown>) => ({ number: 1924, isDraft: false,
  headRefOid: "c0864658aaaaaaaa", author: { login: "x" }, labels: [{ name: "session:worker-capture" }],
  comments: [], statusCheckRollup: [
    { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "CANCELLED",
      detailsUrl: "https://github.com/a11ign/a11ign/actions/runs/35717172571/job/1" },
    { __typename: "CheckRun", name: "ts / run", detailsUrl: "https://github.com/a11ign/a11ign/actions/runs/35717174536/job/2",
      ...live },
  ] });


test("a CANCELLED required check with nothing else running is still red and still reaches its author", { skip: SKIP_FIXTURE }, () => {
  const settled = cancelledGateWhile({ status: "COMPLETED", conclusion: "SUCCESS" });
  const [order] = decide({ prs: [settled], readyRows: [], required: ["gate"] }) as RedCheckOrder[];
  assert.equal(order?.cause, "pr-checks-failing", "nothing is in flight, so nobody else will ever answer it");
  assert.equal(order.session, "worker-capture");
});


/** The checks a held pull request shows: a deliberate refusal and the gate fail, and `ts / run` passes. */
const HELD_RED = [["deliberateRefusals", "FAILURE"], ["gate", "FAILURE"], ["ts / run", "SUCCESS"]] as [string, string][];
/**
 * A draft pull request with `labels`, showing `checks`. A hold on a pull request nobody owns answers its red checks, so no order goes out while it stands.
 * @param labels the label names the pull request carries, holds included
 * @param checks the check runs as `[name, conclusion]` pairs
 */
const heldPr = (labels: string[], checks: [string, string][] = HELD_RED) => ({ number: 2376, isDraft: true,
  headRefOid: "b7fd42fe00000000", author: { login: "x" }, labels: labels.map((name) => ({ name })), comments: [],
  statusCheckRollup: rollupOf(checks) });
const failingOrders = (pr: unknown, required: string[] | null) =>
  (decide({ prs: [pr], readyRows: [], required: required ?? undefined }) as FailingChecksOrder[])
    .filter((o) => o.cause === "pr-checks-failing");
/** A held pull request of worker-5, with `labels` beside its session label, showing `checks`. */
const labelled = (labels: string[], checks: [string, string][] = HELD_RED) => heldPr(["session:worker-5", ...labels], checks);
/** A held pull request of worker-2879's row, showing `checks`, with `labels` on it. */
const routed = (labels: string[], checks: [string, string][] = HELD_RED) =>
  ({ ...heldPr(labels, checks), rowOwner: { session: "worker-2879", row: 2879, source: "closes" } });


test("the same two red jobs WITHOUT the hold still order -- the null is the exemption, not an empty rollup", { skip: SKIP_FIXTURE }, () => {
  for (const required of [["gate"], null]) {
    assertUnheldPullRequestOrders(required);
  }
});

function assertUnheldPullRequestOrders(required: string[] | null): void {
  const [order, ...rest] = failingOrders(heldPr([]), required);
  assert.equal(rest.length, 0);
  assert.equal(order?.session, "ceo");
  assert.equal(order?.causeKey, "ceo/pr-checks-failing/pr-2376/b7fd42fe");
}

test("a THIRD red job ends the exemption, so a real failure under a hold still reaches its session", { skip: SKIP_FIXTURE }, () => {
  const real: [string, string][] = [["deliberateRefusals", "FAILURE"], ["gate", "FAILURE"], ["ts / run", "FAILURE"]];
  for (const required of [["gate"], null]) {
    const [order] = failingOrders(heldPr(["hold:product-manager"], real), required);
    assert.equal(order?.causeKey, "ceo/pr-checks-failing/pr-2376/b7fd42fe",
      `required=${JSON.stringify(required)}: with gate the only REQUIRED check, reading the blocking set alone `
      + "would have called this the hold's doing");
  }
  const noHoldRed: [string, string][] = [["gate", "FAILURE"], ["changeset", "FAILURE"]];
  assert.equal(failingOrders(heldPr(["hold:product-manager"], noHoldRed), ["gate"]).length, 1,
    "a hold does not excuse a red gate whose cause is not the hold (deliberateRefusals is green here)");
});

test("ANY session's hold answers a PR red only from it, the owner's too -- #2993 narrows #2400's clause 1", { skip: SKIP_FIXTURE }, () => {
  assert.deepEqual(failingOrders(heldPr(["hold:ceo"]), ["gate"]), [], "unowned and held by ceo, who is the last answer");
  assert.deepEqual(failingOrders(heldPr(["hold:worker-9"]), ["gate"]), [], "unowned and held by somebody: that is the answer");
  for (const required of [["gate"], null]) {
    assertLabelledPullRequestHoldAnswers(required);
  }
});

function assertLabelledPullRequestHoldAnswers(required: string[] | null): void {
  const real: [string, string][] = [["deliberateRefusals", "FAILURE"], ["gate", "FAILURE"], ["ts / run", "FAILURE"]];
  const where = `required=${JSON.stringify(required)}`;
  assert.deepEqual(failingOrders(labelled(["hold:ceo"]), required), [], `(1) worker-5's PR held by ceo ${where}`);
  assert.deepEqual(failingOrders(labelled(["hold:product-manager"]), required), [], `(1) held by product-manager ${where}`);
  assert.deepEqual(failingOrders(labelled(["hold:worker-5"]), required), [], `worker-5 holding its own PR ${where}`);
  assert.deepEqual(failingOrders(labelled(["hold:ceo", "hold:worker-5"]), required), [], `two holders ${where}`);
  const [order, ...rest] = failingOrders(labelled(["hold:ceo"], real), required);
  assert.equal(rest.length, 0);
  assert.equal(order?.session, "worker-5", `(2) a real ts / run failure under a foreign hold ${where}`);
  assert.equal(failingOrders(labelled([]), required)[0]?.session, "worker-5", `(3) no hold ${where}`);
}

test("a rowOwner-routed PR under any hold generates no order; a third red job or no hold brings it back -- #2935/#2993", { skip: SKIP_FIXTURE }, () => {
  for (const required of [["gate"], null]) {
    assertRoutedPullRequestHoldAnswers(required);
  }
  const labelled = { ...heldPr(["session:worker-5", "hold:product-manager"]), rowOwner: { session: "worker-2879", row: 2879, source: "closes" } };
  assert.deepEqual(failingOrders(labelled, ["gate"]), [], "a labelled PR under product-manager's hold: no order either (#2993)");
});

function assertRoutedPullRequestHoldAnswers(required: string[] | null): void {
  assert.deepEqual(failingOrders(routed(["hold:product-manager"]), required), [],
    `hold:product-manager, row held by worker-2879 (required=${JSON.stringify(required)})`);
  assert.deepEqual(failingOrders(routed(["hold:worker-2879"]), required), [], "the row holder's own hold");
  assert.deepEqual(failingOrders(routed(["hold:ceo"]), required), [], "somebody else's hold (#2993)");
  const real: [string, string][] = [["deliberateRefusals", "FAILURE"], ["gate", "FAILURE"], ["ts / run", "FAILURE"]];
  assert.equal(failingOrders(routed(["hold:product-manager"], real), required)[0]?.session, "worker-2879", "third job red");
  assert.equal(failingOrders(routed([]), required)[0]?.session, "worker-2879", "hold removed");
}

test("HOLD_RED_JOBS names the jobs ci.yml defines, so the exemption cannot go stale on a rename", { skip: SKIP_FIXTURE }, () => {
  const ci = readFileSync(join(HOME_CHECKOUT, ".github/workflows/ci.yml"), "utf8");
  assert.deepEqual([...HOLD_RED_JOBS], ["deliberateRefusals", "gate"]);
  for (const job of HOLD_RED_JOBS) assert.match(ci, new RegExp(String.raw`\n {2}${job}:\n`), `${job} is a job in ci.yml`);
});


const noGhRun = (): string => { throw new Error("the fake code host acts on its own state: no gh is run"); };
/** The escalation outcome of a worker-5 pull request held by product-manager, at the cap, showing `checkNames`. */
const escalatedHeldPr = (checkNames: [string, string][]) => {
  const orders = failingOrders(heldPr(["hold:product-manager"], checkNames), ["gate"]);
  const counts = new Map(orders.map((o) => [o.causeKey, MAX_DELIVERIES]));
  const labelsOfRow = escalationHost();
  const { sent, stuck } = deliver(orders, { agents: [], roster: [] }, { counts, run: () => { throw new Error("nothing may be sent"); } });
  const escalated = escalateStuck(stuck, { run: noGhRun, log: () => {} });
  return { orders, sent, stuck, labelled: escalated, labels: labelsOfRow() };
};
/**
 * The code host the escalation writes to: a world holding row #2376 as `ready`, activated for the test, and a reader of that row's labels. The escalation labels a row through the code host (its own state), so
 * the `run` the wake hands it is one that fails the test if anything reaches for GitHub; what a label write sends to `gh` is asserted in `plugins/github/rows/gate-reads.test.ts`.
 */
function escalationHost(): RowLabelsReader {
  const host = createFakeCodeHost();
  host.rowsWorld.rows.set(2376, fakeRow(host.rowsWorld, 2376, { labels: ["ready"] }));
  substituteCodeHost(host);
  return () => [...host.rowsWorld.rows.get(2376)!.labels];
}

test("a held PR at the cap stops appearing in stuck, and a real failure under the same hold still escalates -- #2400", { skip: SKIP_FIXTURE }, () => {
  const held = escalatedHeldPr(HELD_RED);
  assert.deepEqual([held.orders, held.stuck, held.labelled, held.labels], [[], [], [], ["ready"]],
    "no order, so no stuck line, so no escalation label");
  const real = escalatedHeldPr([["deliberateRefusals", "FAILURE"], ["gate", "FAILURE"], ["changeset", "FAILURE"]]);
  assert.equal(real.orders.length, 1, "POSITIVE CONTROL: the order exists");
  assert.equal(real.stuck.length, 1, "and at the cap it is stuck, by the ordinary count");
  assert.deepEqual(real.labelled, [2376]);
  assert.deepEqual(real.labels, ["ready", "answer:ceo"], "and the code host's row #2376 now carries the escalation label");
});

test("a PR held by SOMEBODY ELSE at the cap is not stuck and gets no needs:chairman -- #2993", { skip: SKIP_FIXTURE }, () => {
  const foreign = ["session:worker-5", "hold:ceo"];
  const at = (checkNames: [string, string][]) => {
    const orders = failingOrders(heldPr(foreign, checkNames), ["gate"]);
    const counts = new Map(orders.map((o) => [o.causeKey, MAX_DELIVERIES]));
    const labelsOfRow = escalationHost();
    const { stuck } = deliver(orders, { agents: [], roster: [] }, { counts, run: () => { throw new Error("nothing may be sent"); } });
    const labelled = escalateStuck(stuck, { run: noGhRun, log: () => {} });
    return { orders, stuck, labelled, labels: labelsOfRow() };
  };
  const held = at(HELD_RED);
  assert.deepEqual([held.orders, held.stuck, held.labelled, held.labels], [[], [], [], ["ready"]], "(4) a foreign hold: nothing to escalate");
  const real = escalatedHeldPr([["deliberateRefusals", "FAILURE"], ["gate", "FAILURE"], ["ts / run", "FAILURE"]]);
  assert.equal(real.orders[0]?.session, "worker-5", "POSITIVE CONTROL: the owner is still ordered on a real failure");
  assert.equal(real.stuck.length, 1, "and at the cap it is stuck, by the ordinary count");
});


test("a SUPERSEDED red run does not wake anyone -- the newest run per name is what counts", { skip: SKIP_FIXTURE }, () => {
  const twice = { number: 1, isDraft: false, isCrossRepository: false, headRefOid: "abc12345aaaaaaaa", author: { login: "x" },
    labels: [{ name: "session:worker-capture" }],
    comments: [{ body: "Review of #1 at `abc12345`, by `reviewer`: convinced." }],
    statusCheckRollup: [
      { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "FAILURE",
        completedAt: "2026-09-19T10:00:00Z" },
      { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "SUCCESS",
        completedAt: "2026-09-19T11:00:00Z" },
    ] };
  assert.deepEqual(decide({ prs: [twice], readyRows: [], required: ["gate"] }), [],
    "the 11:00 SUCCESS supersedes the 10:00 FAILURE -- reading the union reports a green PR as red");

  const newestIsRed = { ...twice, statusCheckRollup: [
    { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "SUCCESS",
      completedAt: "2026-09-19T10:00:00Z" },
    { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "FAILURE",
      completedAt: "2026-09-19T11:00:00Z" },
  ] };
  const [order] = decide({ prs: [newestIsRed], readyRows: [], required: ["gate"] }) as OrderCause[];
  assert.equal(order?.cause, "pr-checks-failing", "a genuinely red newest run must still be reported");
});
