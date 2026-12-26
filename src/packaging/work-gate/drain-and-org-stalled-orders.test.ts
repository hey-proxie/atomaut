// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Importing anything from `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`, work-gate.ts:162), and this file never lets it run: every seam here is handed an injected `run` or reads the fake code host's world (A11-160, step 6: the readers that moved into the GitHub plugin's rows). Measured 2026-09-23 -- 173/173 pass with `gh` off `PATH` entirely and `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` unset, which is what makes this a verified claim rather than a hopeful one. Without it the acceptance job refuses the row's own declared command and verifies NOTHING (#2106 hit exactly that).
/** What a drain withholds and what it still delivers, and the shape of the org-stalled order. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { homeHostConfig } from "../../host/host-config.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { draining, DRAIN_MARKER } from "../../work-gate/reads/read-memo-and-exit.ts";
import { CAUSES, START_CAUSES } from "../../failures/cause-declaration.ts";
import { stalledOrder } from "../../work-gate/orders.ts";
import { blockerClearedOrders } from "../../work-gate-program.ts";
import { unclaimedBlockerClearedOrders } from "../../work-gate/causes/rows-blocker-cleared.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { testEach } from "../../lib/test-each.ts";
import { blockedRow, IN_WINDOW, inFlight, TODAY, heldRow, backlogRow, decide } from "./gate-builders-fixture.ts";
import type { OrderedCause } from "./index.types.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

test("a drain withholds every START cause, so nothing new is taken on", () => {
  const orders = decide({ prs: [], readyRows: [{ number: 90, labels: [{ name: "ready" }] }],
    promotableRows: [{ number: 91, labels: [{ name: "backlog" }] }], drain: true });
  assert.deepEqual(orders.map((o: OrderedCause) => o.cause), [],
    "a row claimed after the rewrite is a branch the force-push strands");
});

test("a drain still delivers the FINISH causes -- work in flight must be able to land", () => {
  const causes = decide({ prs: inFlight(), readyRows: [], drain: true })
    .map((o: OrderedCause) => o.cause).toSorted(compareCodeUnits);
  assert.deepEqual(causes, ["draft-awaiting-verdict", "draft-convinced-not-ready"],
    "the two open drafts needed a verdict and a ready-marking; a stopped tick strands both");
});

test("chairman-blocked survives a drain -- it is the WINDOW'S OWN subject", () => {
  const orders = decide({ prs: [], readyRows: [], chairmanBlocked: [blockedRow(63, 4)], drain: true, nowMs: IN_WINDOW });
  assert.deepEqual(orders.map((o: OrderedCause) => o.cause), ["chairman-blocked"],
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
      { blockedBy: { nodes: [{ number: 1948, state: "CLOSED" }, { number: 1926, state: "CLOSED" }] } })], { today: TODAY })[0],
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
      { blockedBy: { nodes: [{ number: 1993, state: "CLOSED" }, { number: 1972, state: "CLOSED" }] } })], { today: TODAY })[0],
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
