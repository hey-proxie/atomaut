// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Importing anything from `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`, work-gate.ts:162), and this file never lets it run: every seam here is handed an injected `run` or reads the fake code host's world (A11-160, step 6: the readers that moved into the GitHub plugin's rows). Measured 2026-09-23 -- 173/173 pass with `gh` off `PATH` entirely and `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` unset, which is what makes this a verified claim rather than a hopeful one. Without it the acceptance job refuses the row's own declared command and verifies NOTHING (#2106 hit exactly that).
/** The blocker-cleared order: which rows it asks about, the back-off of its repeat asks, and the claimed and clearing cases. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { PROMOTION_ASK_WINDOW_MS, HOUR_MS, PARKED_LABEL } from "../../work-gate/vocabulary.ts";
import { anyBlockerClearingCandidate } from "../../work-gate/tick/tick-decisions-and-flags.ts";
import { CAUSES, START_CAUSES, JUDGMENT_CAUSES } from "../../failures/cause-declaration.ts";
import { blockerClearedOrders } from "../../work-gate-program.ts";
import { unclaimedBlockerClearedOrders, unclaimedClearings, promotionAskWindow, readRecentlyClosed, PROMOTION_ASK_OFFSETS_MS, PROMOTION_ASK_PERIOD_MS } from "../../work-gate/causes/rows-blocker-cleared.ts";
import { NEEDS_CHAIRMAN_LABEL as CHAIRMAN_LABEL } from "../../project/project-vocabulary.ts";
import { ANSWER_PREFIX } from "../../holds/waiting-condition.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { readLedger } from "../../wake/session-endings.ts";
import { MAX_DELIVERIES } from "../../wake/fyi-delivery-and-limits.ts";
import { undelivered, JUDGMENT_TTL_MS, deliveryCounts } from "../../wake/seat-reset.ts";
import { testEach } from "../../lib/test-each.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { HeldRow } from "./blocker-cleared-orders.types.ts";
import { seedWorld, noGh, TODAY, NOW, blockedByClosed, heldRow, backlogRow, readyRow, decide } from "./gate-builders-fixture.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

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
  const [first] = blockerClearedOrders([row1756()], { today: TODAY, nowMs: T2741 + 20 * 60_000, closings: closedAt1756 });
  assert.equal(first?.causeKey, FIRST_1756_KEY,
    "POSITIVE CONTROL: shipping this does not re-fire every key already in the ledger");
  assert.deepEqual(blockerClearedOrders([row1756()], { today: TODAY, nowMs: T2741 + 3 * HOUR_MS, closings: closedAt1756 }), [],
    "an unanswered clearing is NOT re-asked on the old twenty-minute or two-hour TTL");
  const [second] = blockerClearedOrders([row1756()], { today: TODAY, nowMs: T2741 + 6 * HOUR_MS + 60_000, closings: closedAt1756 });
  assert.equal(second?.causeKey, `${FIRST_1756_KEY}@6h`,
    "the same row IS asked again at the schedule's next horizon, under a NEW key");
});

test("#2741: with no closing times (an old caller, or a refused read), every ask is the unstaged first one", () => {
  for (const now of [T2741 + 20 * 60_000, T2741 + 3 * HOUR_MS, T2741 + 40 * HOUR_MS]) {
    assert.deepEqual(blockerClearedOrders([row1756()], { today: TODAY, nowMs: now }).map((o) => o.causeKey), [FIRST_1756_KEY],
      `now=${now}`);
  }
});

test("#2741: decide() passes the closing times through, and without them behaves as before", () => {
  const state = { prs: [], readyRows: [], openRows: [row1756()] };
  const asked = (closings?: Map<number, number>) =>
    decide({ ...state, ...(closings === undefined ? {} : { closings }) })
      .filter((o) => o.cause === "blocker-cleared").length;
  assert.equal(asked(), 1, "a caller that passes nothing gets the unstaged ask");
  const thirtyHoursAgo = Date.now() - 30 * HOUR_MS;
  const fiveMinutesAgo = Date.now() - 5 * 60_000;
  assert.equal(asked(new Map([[1931, thirtyHoursAgo], [1959, thirtyHoursAgo]])), 0,
    "and one that passes closing times gets the backoff: 30h after the clearing is between the 24h and 72h asks");
  assert.equal(asked(new Map([[1931, fiveMinutesAgo], [1959, fiveMinutesAgo]])), 1,
    "POSITIVE CONTROL: a fresh clearing is still asked");
});

test("#2741: THROUGH wake's ledger, no window's causeKey is delivered enough times on its own to escalate", () => {
  const TICK = 2 * 60_000;
  const judgment = new Set(JUDGMENT_CAUSES);
  let ledger = "";
  const pendingAt = (now: number) => undelivered(blockerClearedOrders([row1756()], { today: TODAY, nowMs: now, closings: closedAt1756 }),
    readLedger("ledger", { read: () => ledger, now, judgment }));
  for (let now = T2741 + TICK; now <= T2741 + 30 * HOUR_MS; now += TICK) {
    for (const o of pendingAt(now)) ledger += `${now}\t${o.causeKey}\n`;
  }
  const counts = deliveryCounts("ledger", () => ledger);
  assert.deepEqual(counts.keys().toArray().toSorted(compareCodeUnits), [FIRST_1756_KEY, `${FIRST_1756_KEY}@24h`, `${FIRST_1756_KEY}@6h`],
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
  const pendingAt = (now: number) => undelivered(blockerClearedOrders([row1756()], { today: TODAY, nowMs: now }),
    readLedger("ledger", { read: () => ledger, now, judgment }));
  for (let now = T2741 + TICK; now <= T2741 + 30 * HOUR_MS; now += TICK) {
    for (const o of pendingAt(now)) ledger += `${now}\t${o.causeKey}\n`;
  }
  const counts = deliveryCounts("ledger", () => ledger);
  assert.deepEqual(counts.keys().toArray(), [FIRST_1756_KEY], "one key for the whole span, with no closing times");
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

testEach("#2780: a CLAIMED row that is WAITING, so its cleared blockers order no pick-up", [
  {
    name: "#2780: a CLAIMED row labelled `needs:chairman` is WAITING, so its cleared blockers order no pick-up",
    row: () => heldRow(2623, "worker-2623", { ...blockedByClosed,
      labels: [{ name: "in-progress" }, { name: "session:worker-2623" }, { name: CHAIRMAN_LABEL }] }),
    deepMessage: "#2623 was told to PICK IT BACK UP at every re-ask for a row whose one remaining step was the chairman's",
    candidateMessage: "`main` pays `readRecentlyClosed` on this predicate, so it must not count the row either",
    control: () => heldRow(2623, "worker-2623", blockedByClosed),
    check: (_row: HeldRow, control: HeldRow) => {
      assert.equal(blockerClearedOrders([control], { today: TODAY }).length, 1,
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
    check: (parked: HeldRow, control: HeldRow) => {
      assert.equal(blockerClearedOrders([control], { today: TODAY }).length, 1,
        "POSITIVE CONTROL: without `parked` the same claimed row still reaches its holder");
      assert.equal(blockerClearedOrders([parked, heldRow(2569, "worker-2569", blockedByClosed)], { today: TODAY })
        .map((o) => o.session).join(','), "worker-2569", "only the labelled row of a mixed set is dropped");
    },
  },
], (scenario) => {
  const row = scenario.row();
  assert.deepEqual(blockerClearedOrders([row], { today: TODAY }), [], scenario.deepMessage);
  assert.equal(anyBlockerClearingCandidate([row], TODAY), false, scenario.candidateMessage);
  scenario.check(row, scenario.control());
});

test("#2139: the three shapes that are NOT a clearing, against the one that is", () => {
  assert.deepEqual(unclaimedBlockerClearedOrders([backlogRow(1998)], { today: TODAY }), [],
    "a row that never declared a blocker is not freshly unblocked -- without this, every backlog row in "
    + "the tracker is announced on the first tick after this ships");
  assert.deepEqual(unclaimedBlockerClearedOrders([backlogRow(1998,
    { blockedBy: { nodes: [{ number: 1993, state: "CLOSED" }, { number: 1918, state: "OPEN" }] } })], { today: TODAY }), [],
    "the LAST condition to clear is the one that frees a row");
  assert.deepEqual(unclaimedBlockerClearedOrders([backlogRow(1998,
    { ...blockedByClosed, body: "Not-before: 2026-09-30" })], { today: TODAY }), [],
    "its `blockedBy` cleared and its `Not-before:` did not -- `waitingOn` is asked in full");
  assert.deepEqual(unclaimedBlockerClearedOrders([{ ...backlogRow(1998), ...blockedByClosed,
    labels: [{ name: "backlog" }, { name: `${ANSWER_PREFIX}ceo` }] }], { today: TODAY }), [],
    "#2005's rule: a row waiting on a ruling must not be made to look free");
  assert.equal(unclaimedBlockerClearedOrders([backlogRow(1998, blockedByClosed)], { today: TODAY }).length, 1,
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
  assert.deepEqual(unclaimedBlockerClearedOrders([labelled], { today: TODAY }), [], scenario.waiting);
  assert.equal(unclaimedClearings([labelled], TODAY).length, 0,
    "`main` reads this population before paying for `readRecentlyClosed`, so it must not count the row either");
  assert.equal(unclaimedBlockerClearedOrders([{ ...labelled,
    labels: [{ name: "backlog" }, { name: "lane:any" }] }], { today: TODAY }).length, 1, scenario.control);
});

test("#2139: a CLAIMED row is `blocker-cleared`'s, and a `ready` row is already offered", () => {
  const claimed = { ...backlogRow(1908), ...blockedByClosed,
    labels: [{ name: "in-progress" }, { name: "session:worker-capture" }] };
  assert.deepEqual(unclaimedBlockerClearedOrders([claimed], { today: TODAY }), [],
    "the two causes address different populations and must not be collapsed: this one would tell "
    + "`product-manager` to promote a row somebody is already building");
  assert.equal(blockerClearedOrders([claimed], { today: TODAY }).length, 1,
    "POSITIVE CONTROL on that exclusion -- the claimed row is not dropped, it is the other cause's");
  assert.deepEqual(unclaimedBlockerClearedOrders([{ ...backlogRow(1998), ...blockedByClosed,
    labels: [{ name: "ready" }, { name: "lane:any" }] }], { today: TODAY }), [],
    "`ready-row-unclaimed` owns a row that is already on the shelf");
});

test("#2139: a row hidden by a NOT_PICKABLE label is REPORTED with the label named, never as free", () => {
  const [order] = unclaimedBlockerClearedOrders([{ ...backlogRow(1561), ...blockedByClosed,
    labels: [{ name: "backlog" }, { name: "blocked" }] }], { today: TODAY });
  assert.ok(order, "excluding it is how #1561 sat 4h30m after its own edge cleared");
  assert.match(order?.prompt ?? "", /IT STILL CARRIES `blocked`/,
    "the order must not report a row that nothing will pick up as free");
  assert.match(order?.prompt ?? "", /Take the label off if its condition has become true/, "and it names the one edit that answers it");
  assert.match(order?.prompt ?? "", /if the wait is real, record it in\s+one of the three fields above, so that it clears itself/);
  assert.doesNotMatch(order?.prompt ?? "", /a person/);
  assert.doesNotMatch(order?.prompt ?? "", /4h30m|2026-09-23/, "the cost of the 2026-09-23 incident lives in the builder's comment, not the order (#3444)");
  const clean = unclaimedBlockerClearedOrders([backlogRow(1998, blockedByClosed)], { today: TODAY });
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

/** The backlog row #2161, whose blocker #2139 closed at `T0`, and the closing times that say so. */
const clearedRow = () => backlogRow(2161, { blockedBy: { nodes: [{ number: 2139, state: "CLOSED" }] } });

const closedAtT0 = new Map([[2139, T0]]);

const askKeys = (rows: object[], now: number, closings: Map<number, number> | null = closedAtT0) =>
  unclaimedBlockerClearedOrders(rows, { today: TODAY, closings: closings ?? undefined, now }).map((o) => o.causeKey);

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
  const row = [clearedRow()];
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
  assert.deepEqual(askKeys([clearedRow()], T0 + 30.5 * HOUR, closings), [],
    "CONTROL: the old set, unchanged, is still in its silence at the same instant");
});

test("#2286: a row whose ANSWER has been written is not asked at all, even inside a window", () => {
  const now = T0 + 20 * 60_000;
  const inside = (extra: Record<string, unknown>) => askKeys([{ ...clearedRow(), ...extra }], now);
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
  assert.deepEqual(askKeys([clearedRow()], T0 + 20 * 60_000, null), [FIRST_KEY],
    "no closing time means the gate cannot tell a fresh clearing from an old one, and silencing a fresh "
    + "one is the 16h09m stranding #2139 ended");
  assert.deepEqual(askKeys([clearedRow()], T0 + 3 * HOUR, null), [FIRST_KEY],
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
  const row = [clearedRow()];
  const unknown = new Map<number, number>();
  assert.deepEqual(askKeys(row, Date.parse("2026-09-23T12:00:00Z"), unknown), [],
    "an unknown closing is OLD, so 12:00Z on a day that is not a 72h multiple is between asks");
  const grid = Math.ceil(Date.parse("2026-09-23T12:00:00Z") / PROMOTION_ASK_PERIOD_MS) * PROMOTION_ASK_PERIOD_MS;
  assert.equal(askKeys(row, grid + 60_000, unknown).length, 1,
    "POSITIVE CONTROL: and it is asked once per 72h, so an old clearing is never silent either");
});

test("#2286: decide() passes the closing times through, and without them behaves as before", () => {
  const state = { prs: [], readyRows: [readyRow(2222)], openRows: [clearedRow()] };
  const asked = (closings?: Map<number, number>) =>
    decide({ ...state, ...(closings === undefined ? {} : { closings }) })
      .filter((o) => o.cause === "unclaimed-blocker-cleared").length;
  assert.equal(asked(), 1, "a caller that passes nothing gets the unstaged ask");
  const almostThirtyHoursAgo = Date.now() - 30 * HOUR + 3 * 60_000;
  assert.equal(asked(new Map([[2139, almostThirtyHoursAgo]])), 0,
    "and one that passes closing times gets the backoff: 30h after the clearing is between the 24h and 72h asks");
  const fiveMinutesAgo = Date.now() - 5 * 60_000;
  assert.equal(asked(new Map([[2139, fiveMinutesAgo]])), 1, "POSITIVE CONTROL: a fresh one is asked");
});

test("#2286: THROUGH wake's ledger, ten hours of an unanswered row is 2 deliveries, not 6", () => {
  const row = [clearedRow()];
  const TICK = 10 * 60_000;
  const judgment = new Set(JUDGMENT_CAUSES);
  const replay = (closings: Map<number, number> | null) => {
    let ledger = "";
    let delivered = 0;
    const pendingAt = (now: number) => undelivered(unclaimedBlockerClearedOrders(row, { today: TODAY, closings: closings ?? undefined, now }),
      readLedger("ledger", { read: () => ledger, now, judgment }));
    for (let now = T0 + TICK; now <= T0 + 10 * HOUR; now += TICK) {
      for (const order of pendingAt(now)) {
        ledger += `${now}\t${order.causeKey}\n`;
        delivered += 1;
      }
    }
    return delivered;
  };
  assert.equal(replay(null), 5,
    "POSITIVE CONTROL: with no backoff the SAME loop reproduces the measured treadmill -- one delivery "
    + "per two-hour TTL -- so the 2 below is the schedule, not a loop that cannot deliver");
  assert.equal(replay(closedAtT0), 2, "the first ask, and the six-hour one -- and nothing between");
});
