// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: MAX_ROW_ORDERS_PER_TICK -- #827. Importing anything from `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`, work-gate.ts:162), and this file never lets it run: every seam here is handed an injected `run` or reads the fake code host's world (A11-160, step 6: the readers that moved into the GitHub plugin's rows). Measured 2026-09-23 -- 173/173 pass with `gh` off `PATH` entirely and `GH_TOKEN`/`GITHUB_TOKEN`/`GH_CONFIG_DIR` unset, which is what makes this a verified claim rather than a hopeful one. Without it the acceptance job refuses the row's own declared command and verifies NOTHING (#2106 hit exactly that).
/** Rows that wait on a blocker, a date, an hour or a label, and rows marked blocked that name nothing. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { OPEN_ROWS_LIMIT, GH_READS } from "../../work-gate/reads/read-memo-and-exit.ts";
import { readPromotableRows, readOpenRows } from "../../work-gate/reads.ts";
import { stalledOrder, openRowState, waitingBreakdown } from "../../work-gate/orders.ts";
import { partitionUnclaimed } from "../../work-gate/causes/rows-claims.ts";
import { deadMansSwitch } from "../../work-gate/causes/org-health-host.ts";
import { unfiledEpics, epicOrders } from "../../work-gate/causes/rows-epics.ts";
import { blockedWithoutReferent, blockedReferentOrders } from "../../work-gate/causes/rows-answers.ts";
import { NEEDS_CHAIRMAN_LABEL as CHAIRMAN_LABEL } from "../../project/project-vocabulary.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { testEach } from "../../lib/test-each.ts";
import { workGateSource } from "../../lib/source-reading/work-gate-source.ts";
import { connectionOf } from "../row-state/rows-by-label-fixtures.ts";
import type { FakeRow } from "../row-state/rows-by-label-fixtures.types.ts";
import { readyRow, COMPLETE_BODY, decide } from "./gate-builders-fixture.ts";
import type { DecidedOrder, NumberedRow, OrderPrompt } from "./index.types.ts";
import type { CauseAndDiscriminator, NowClock, SessionAndCauseKey } from "./waiting-and-blocked-rows.types.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

test("the gate's read count is counted, not remembered", () => {
  assert.equal(GH_READS.unconditional.length, 14,
    "if you add or remove an unconditional read, this number and every comment quoting it move together");
  assert.ok(!("conditionalOnSilence" in GH_READS),
    "nothing is conditional on silence any more -- the second open-rows read was deleted");
  assert.ok(!("conditionalOnEmptyShelf" in GH_READS), "no read is conditional on the shelf any more -- the epics ride the all-open read");
  const openRead: string[][] = [];
  readOpenRows({ run: (commandArguments: string[]) => {
    openRead.push(commandArguments);
    return "[]";
  } });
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
  const [order] = decide({ prs: [], readyRows: [], promotableRows: read(closed) }) as SessionAndCauseKey[];
  assert.equal(order.session, "ceo");
  assert.match(order.causeKey, /lane-backlog-unpromoted\/row-5/,
    "keyed on the ROW (#1799), so one row's judgment is not reopened when another row moves");
});

test("a row waiting on a DATE stops re-prompting its owner until that date", () => {
  const row = [waitingRow(1234, { body: "Not-before: 2026-09-21" })];
  const read = (today: string) => {
    const orig = Date.now;
    Date.now = () => new Date(`${today}T12:00:00Z`).getTime();
    return readRestoringClock(row, orig);
  };
  assert.deepEqual(read("2026-09-19"), [], "silent on the 19th and the 20th");
  assert.equal(read("2026-09-21")?.length, 1, "and back on the day itself, with no human involved");
});

function readRestoringClock(row: Parameters<typeof connectionOf>[0], orig: NowClock) {
  try {
    return readShelfNotRefused(row);
  } finally {
    Date.now = orig;
  }
}

function readShelfNotRefused(row: Parameters<typeof connectionOf>[0]) {
  const got = readPromotableRows(() => connectionOf(row));
  assert.ok(got !== null, "a fixture read is never refused");
  return got;
}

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

  const [order] = deadMansSwitch({ orders: [], drain: false, openRows: [{ number: 3 }], log }) as CauseAndDiscriminator[];
  assert.equal(order?.cause, "org-stalled");
  assert.equal(order?.discriminator, "1", "the reachable count is the discriminator, derived not re-read");
});

test("main hands the switch the UN-COALESCED read, not the `?? []` one", () => {
  const source = workGateSource();
  const calls = source.matchAll(/deadMansSwitch\(\{[^}]*\}\)/g).map(([text]) => text).toArray();
  const name = calls.map((c) => c.match(/openRows:\s*(\w+)/)?.[1]).find(Boolean) ?? "";
  assert.ok(name, `main must pass openRows into the switch; found ${JSON.stringify(calls)}`);
  assert.match(source, new RegExp(String.raw`const \{[^}]*\b${name}\b[^}]*\} = readLanesAfterOutageCheck\(\);`),
    `${name} must be the raw read -- a \`?? []\` here reads a gh outage as a healthy silent org (#1286)`);
  assert.match(source, /openRowsRead: readOpenRows\(\{ run: read \}\),/,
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
    stalledOrder({ orders: [], openRows: 20, waiting: waitingBreakdown([{ number: 3 }], "2026-09-22") })]) assertUnexplainedStallWording(order);
});

function assertUnexplainedStallWording(order: ReturnType<typeof stalledOrder>) {
  const prompt = order?.prompt ?? "";
  assert.match(prompt, /NOTHING IS REACHABLE/);
  assert.match(prompt, /`blocked`, `fleet-gated`, `epic`, a lane, a claim/,
    "the labels-and-lanes enumeration is still the right answer when nothing declares a wait");
  assert.match(prompt, /READ THE BACKLOG AND SAY WHY/);
  assert.doesNotMatch(prompt, /waiting condition|not before|blocked by #/,
    "a paragraph saying '0 rows are waiting' is noise on the page that matters most");
}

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
  const [order] = blockedReferentOrders([staleBlocked(1731)], [], "2026-09-20") as DecidedOrder[];
  assert.deepEqual([order.session, order.cause, order.causeKey],
    ["product-manager", "blocked-unexaminable", "product-manager/blocked-unexaminable/row-1731"]);
  assert.match(order.prompt, /--add-blocked-by/);
  assert.match(order.prompt, /Not-before: YYYY-MM-DD/);
  assert.match(order.prompt, /REMOVE the `blocked` label/);
});

test("`blocked` is NOT banned -- a wait neither mechanism can express is real", () => {
  const [order] = blockedReferentOrders([staleBlocked(1520)], [], "2026-09-20") as OrderPrompt[];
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

  assert.deepEqual(unfiledEpics([blocked, dated, plain], "2026-09-20").map((epic) => epic.number), [34],
    "only the epic that is genuinely unfiled AND not waiting");
  assert.deepEqual(epicOrders([blocked, dated], []), [],
    "and an epic waiting on a recorded condition produces no order at all");
});

test("a CLEARED blocker makes the epic unfiled again, with no human involved", () => {
  const cleared = { number: 57, subIssuesSummary: { total: 0 },
    blockedBy: { nodes: [{ number: 9, state: "CLOSED" }] } };
  assert.deepEqual(unfiledEpics([cleared], "2026-09-20").map((epic) => epic.number), [57]);
});

test("readOpenRows fetches the fields an epic cause lives in", () => {
  const calls: string[][] = [];
  readOpenRows({ run: (commandArguments: string[]) => {
    calls.push(commandArguments);
    return "[]";
  } });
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
    labels: [{ name: "blocked" }] }], [], "2026-09-20") as OrderPrompt[];
  assert.match(order.prompt, /ONE of three things/);
  assert.doesNotMatch(order.prompt, /needs:chairman/);
  assert.match(order.prompt, /AND ADD A `Not-before:` FOR WHEN IT SHOULD NEXT BE\s+RE-CHECKED/,
    "an explained wait must carry a horizon, or it is a loop rather than an answer");
});

const clock = (iso: string) => ({ today: "2026-09-23", nowMs: Date.parse(iso) });

test("#2113: a Ready row waiting on an HOUR is shelved before it and offered after, on one date", () => {
  const dated = readyRow(2002, { body: `${COMPLETE_BODY}\n## Not-before: 2026-09-23T06:10:00Z` });
  const early = partitionUnclaimed([dated, readyRow(2003)], [], { clock: clock("2026-09-23T00:20:00Z") });
  assert.deepEqual(early.offerable.map((r: NumberedRow) => r.number), [2003],
    "#2003 declares nothing and is still offered -- without it a gate that shelved everything would pass");
  assert.equal(early.blocked.length, 1, "shelved with a reason, never silently dropped");
  assert.equal(early.blocked[0].number, 2002);
  assert.match(early.blocked[0].reason, /not before 2026-09-23T06:10:00Z .*clears itself/,
    "the shelf line names the HOUR: a reader deciding whether to wait cannot use the day it falls in");

  const late = partitionUnclaimed([dated, readyRow(2003)], [], { clock: clock("2026-09-23T07:14:00Z") });
  assert.deepEqual(late.offerable.map((r: NumberedRow) => r.number), [2002, 2003],
    "the ONLY thing that changed is the clock, so nothing else can be what released it");
  assert.deepEqual(late.blocked, []);
});

test("#2113: a date-only Ready row is offered and shelved exactly as it was before the widening", () => {
  const dated = readyRow(2002, { body: `${COMPLETE_BODY}\nNot-before: 2026-09-24` });
  for (const at of ["2026-09-23T00:00:00Z", "2026-09-23T23:59:59Z"]) assertShelvedUntilItsDate(dated, at);
  const arrived = partitionUnclaimed([dated], [],
    { clock: { today: "2026-09-24", nowMs: Date.parse("2026-09-24T00:00:00Z") } });
  assert.deepEqual(arrived.offerable.map((r: NumberedRow) => r.number), [2002],
    "and the day itself is not 'before' it -- the rule this field has always had");
});

function assertShelvedUntilItsDate(dated: ReturnType<typeof readyRow>, at: string) {
  const { offerable, blocked } = partitionUnclaimed([dated], [],
    { clock: { today: "2026-09-23", nowMs: Date.parse(at) } });
  assert.deepEqual(offerable, [], `tomorrow's date still shelves the row at ${at}`);
  assert.match(blocked[0].reason, /not before 2026-09-24/);
}
