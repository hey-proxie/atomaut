// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Importing anything from `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`, work-gate.ts:162), and this file never lets it run: every seam here is handed an injected `run` or reads the fake code host's world (A11-160, step 6: the readers that moved into the GitHub plugin's rows). Measured 2026-09-23 -- 173/173 pass with `gh` off `PATH` entirely and `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` unset, which is what makes this a verified claim rather than a hopeful one. Without it the acceptance job refuses the row's own declared command and verifies NOTHING (#2106 hit exactly that).
/** The fleet batch: every open fleet-gated row offered as one order, and the waits and screens that take a row out of it. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { GH_READS } from "../../work-gate/reads/read-memo-and-exit.ts";
import { blockerClearedOrders } from "../../work-gate.ts";
import { fleetBatchRows, fleetBatchOrders, partitionFleetBatch, FLEET_GATED_SELECTOR } from "../../work-gate/causes/rows-fleet-batch.ts";
import { NEEDS_CHAIRMAN_LABEL as CHAIRMAN_LABEL } from "../../project/project-vocabulary.ts";
import { ANSWER_PREFIX } from "../../holds/waiting-condition.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { workGateSource } from "../../lib/work-gate-source.ts";
import { TODAY, NOW, blockedByClosed, heldRow, openPr, decide } from "./gate-builders-fixture.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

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

test("#2027: one still-open blocker is not a clearing -- the positive control on the negative", () => {
  assert.deepEqual(blockerClearedOrders([heldRow(1908, "worker-capture",
    { blockedBy: { nodes: [{ number: 1948, state: "CLOSED" }, { number: 1918, state: "OPEN" }] } })], { today: TODAY }), [],
    "the LAST condition to clear is the one that frees a row");
});

test("#2027: a row that never declared a blocker is not freshly unblocked", () => {
  assert.deepEqual(blockerClearedOrders([heldRow(1908, "worker-capture")], { today: TODAY }), []);
  assert.deepEqual(blockerClearedOrders([heldRow(1908, "worker-capture",
    { blockedBy: { nodes: [] } })], { today: TODAY }), [], "an empty node list is the same statement");
});

test("#2027: an UNCLAIMED row's cleared blocker is not this cause -- `ready-row-unclaimed` owns that", () => {
  const unclaimed = { number: 1908, labels: [{ name: "ready" }], ...blockedByClosed };
  assert.deepEqual(blockerClearedOrders([unclaimed], { today: TODAY }), [],
    "this cause exists for the gap where a row is HELD; offering a free row is another cause's job");
  const noSession = { number: 1908, labels: [{ name: "in-progress" }], ...blockedByClosed };
  assert.deepEqual(blockerClearedOrders([noSession], { today: TODAY }), [],
    "a claim with no `session:` label names nobody to wake, and waking a session called \"\" is an order "
    + "with nowhere to go");
  const stranded = { number: 1908, ...blockedByClosed,
    labels: [{ name: "was-ready" }, { name: "session:worker-capture" }] };
  assert.deepEqual(blockerClearedOrders([stranded], { today: TODAY }), [],
    "the claim label is what says a session is HOLDING the row, and it is the claim this cause resumes");
});

test("#2027: a row still waiting on a DATE or an ANSWER is not announced as runnable", () => {
  assert.deepEqual(blockerClearedOrders([heldRow(1908, "worker-capture",
    { ...blockedByClosed, body: "Not-before: 2026-09-30" })], { today: TODAY }), [],
    "its `blockedBy` cleared and its `Not-before:` did not");
  const owing = { number: 1908, ...blockedByClosed,
    labels: [{ name: "in-progress" }, { name: "session:worker-capture" },
      { name: `${ANSWER_PREFIX}ceo` }] };
  assert.deepEqual(blockerClearedOrders([owing], { today: TODAY }), [],
    "#2005's rule: a row waiting on a ruling must not be made to look free");
});

test("#2186: a row the FLEET holds is not announced as runnable until the hold passes", () => {
  const held = heldRow(2114, "worker-judge", { ...blockedByClosed, body: "Fleet-hold-until: 2026-09-23T22:00:00Z" });
  assert.deepEqual(blockerClearedOrders([held], { today: TODAY, nowMs: NOW }), [],
    "a live fleet hold is as disqualifying to a holder as an open `blockedBy` edge");
  const [order] = blockerClearedOrders([held], { today: TODAY, nowMs: Date.parse("2026-09-23T22:00:01Z") });
  assert.equal(order?.session, "worker-judge",
    "and the SAME row is woken once the timestamp has passed -- the other direction, or this is a mute button");
  assert.equal(order?.cause, "blocker-cleared");
});

test("#2161: the SAME row is announced with no pull request and screened once one names it -- both ways", () => {
  const row = heldRow(2031, "worker-capture", { blockedBy: { nodes: [{ number: 2014, state: "CLOSED" }] } });
  const [unresumed] = blockerClearedOrders([row], { today: TODAY, nowMs: NOW, openPrs: [openPr(2999, "Closes #1111")] });
  assert.equal(unresumed?.session, "worker-capture",
    "POSITIVE CONTROL: an open PR for ANOTHER row is not this holder's answer, so the order still goes");
  assert.equal(unresumed?.causeKey, "worker-capture/blocker-cleared/row-2031/2014");
  assert.deepEqual(blockerClearedOrders([row], { today: TODAY, nowMs: NOW, openPrs: [] }).map((o) => o.causeKey),
    ["worker-capture/blocker-cleared/row-2031/2014"], "no open PR at all: the holder has not resumed");
  assert.deepEqual(blockerClearedOrders([row], { today: TODAY, nowMs: NOW, openPrs: [openPr(2156, "Closes #2031")] }), [],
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
  assert.deepEqual(blockerClearedOrders([waiting], { today: TODAY, nowMs: NOW, openPrs: [heldPrOf(2376, "Closes #2359", ["hold:worker-9"])] }), [],
    "while the edge is OPEN nobody is woken -- the positive control's other side");
  const cleared = heldRow(2359, "worker-9", { blockedBy: { nodes: [{ number: 2399, state: "CLOSED" }] } });
  const [order] = blockerClearedOrders([cleared], { today: TODAY, nowMs: NOW, openPrs: [heldPrOf(2376, "Closes #2359", ["hold:worker-9"])] });
  assert.equal(order?.session, "worker-9", "the edge is what wakes the owner: no other message is needed");
  assert.equal(order?.causeKey, "worker-9/blocker-cleared/row-2359/2399");
  assert.deepEqual(blockerClearedOrders([cleared], { today: TODAY, nowMs: NOW, openPrs: [heldPrOf(2376, "Closes #2359", ["session:worker-9"])] }), [],
    "and an UNHELD open PR still screens, exactly as #2161 says: only the hold changes the reading");
});

test("#2161: it is the DECLARATION that screens, in every spelling the merge gate reads", () => {
  const row = heldRow(2170, "worker-judge", { ...blockedByClosed });
  for (const body of ["Closes #2170", "Closes: #2170", "Closes #2100, #2170", "Closes #2100\nCloses #2170"]) {
    assert.deepEqual(blockerClearedOrders([row], { today: TODAY, nowMs: NOW, openPrs: [openPr(2246, body)] }), [], `\`${body}\``);
  }
  for (const body of ["Closes: none -- docs only", "see #2170 for context", "", null]) {
    assert.equal(blockerClearedOrders([row], { today: TODAY, nowMs: NOW, openPrs: [openPr(2246, body as string)] }).length, 1,
      `${JSON.stringify(body)} names no row`);
  }
});

test("#2161: a truncated file list does not withdraw the screen -- it reads `prs`, not `comparablePrFiles`", () => {
  const big = { number: 2246, body: "Closes #2170", files: [{ path: "a" }], changedFiles: 400 };
  assert.deepEqual(blockerClearedOrders([heldRow(2170, "worker-judge", { ...blockedByClosed })], { today: TODAY, nowMs: NOW, openPrs: [big] }), []);
});

test("#2161: the narrowing REMOVES nothing but the resumed row -- one orders, one does not, side by side", () => {
  const rows = [heldRow(2031, "worker-capture", { ...blockedByClosed }),
    heldRow(2145, "worker-5", { ...blockedByClosed })];
  assert.deepEqual(blockerClearedOrders(rows, { today: TODAY, nowMs: NOW, openPrs: [openPr(2156, "Closes #2031")] }).map((o) => o.session),
    ["worker-5"], "the holder who has NOT resumed is still told, with #2027's prompt");
  assert.match(blockerClearedOrders(rows, { today: TODAY, nowMs: NOW, openPrs: [openPr(2156, "Closes #2031")] })[0]?.prompt ?? "",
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
