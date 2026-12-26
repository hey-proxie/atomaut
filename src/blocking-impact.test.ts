// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- no `gh` call is made here; the tick is handed its blocked list, a resolver and a scratch directory (a11ign/a11ign#4602)
/**
 * Five rows shelved for 30 minutes is a ledger incident, which is why the gate's thresholds are those.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { B4_PR, B4_ROW, behind, MINUTE, resolve, T0 } from "./blocking-impact/blocking-impact-fixture.ts";
import { buildReport } from "./org-retro/journal-stats-and-verdicts.ts";
import { renderReport } from "./org-retro.ts";
import { advance, BLOCKING_MIN_MINUTES, BLOCKING_MIN_ROWS, heldRefOf, holdingsOf, type Incident, MAX_TICK_GAP_MS, resolverOf, rowComment, type Shelved, topBlocker, wakeOrder, wakeText } from "./blocking-impact.ts";
import type { BlockingRecord } from "./index.types.ts";
import type { ClosingPr, RunOutcome, SessionHolder, TickHoldings } from "./blocking-impact.types.ts";

/**
 * Run one tick a minute for `minutes` minutes from `T0` over the same blocked list, collecting every incident.
 * @param blocked the shelved rows, the same at every tick
 * @param minutes how many minutes of ticks to run
 */
function runFor(blocked: Shelved[], minutes: number): RunOutcome {
  let record: BlockingRecord | null = null;
  const incidents: Incident[] = [];
  const { holdings } = holdingsOf(blocked, resolve);
  for (let minute = 0; minute <= minutes; minute += 1) {
    record = advanceCollectingIncidents(record, { now: T0 + minute * MINUTE, holdings }, incidents);
  }
  return { record, incidents };
}

function advanceCollectingIncidents(record: BlockingRecord | null, tick: TickHoldings, incidents: Incident[]): BlockingRecord {
  const step = advance(record, tick);
  incidents.push(...step.incidents);
  return step.record;
}

test("the thresholds are the row's: 5 rows, 30 minutes", () => {
  assert.equal(BLOCKING_MIN_ROWS, 5);
  assert.equal(BLOCKING_MIN_MINUTES, 30);
});

test("5 shelved rows at 29 minutes do not fire, and at 31 minutes they do", () => {
  assert.deepEqual(runFor(behind(100, 5), 29).incidents, [], "29 minutes is under the line");
  const { incidents } = runFor(behind(100, 5), 31);
  assert.equal(incidents.length, 1, "positive control: 31 minutes fires");
  assert.deepEqual(incidents[0], { holder: "worker-a", since: T0, minutes: 30, rows: [1001, 1002, 1003, 1004, 1005], heldRows: [100] }, "it fires at the first tick that reaches 30 minutes");
});

test("4 shelved rows at 31 minutes do not fire", () => {
  assert.deepEqual(runFor(behind(100, 4), 31).incidents, []);
  assert.equal(runFor(behind(100, 5), 31).incidents.length, 1, "positive control: the same minutes with a fifth row fire");
});

test("an episode is ONE incident, not one per tick", () => {
  assert.equal(runFor(behind(100, 5), 120).incidents.length, 1, "two hours of ticks, one incident");
});

test("an episode that ended and began again is a second incident", () => {
  const blocked = behind(100, 5);
  const { holdings } = holdingsOf(blocked, resolve);
  const quiet = holdingsOf(behind(100, 2), resolve).holdings;
  let record: BlockingRecord | null = null;
  const incidents: Incident[] = [];
  const ticks = [...Array.from({ length: 36 }, () => holdings), quiet, ...Array.from({ length: 36 }, () => holdings)];
  for (const [index, held] of ticks.entries()) record = advanceCollectingIncidents(record, { now: T0 + index * MINUTE, holdings: held }, incidents);
  assert.equal(incidents.length, 2);
  assert.notEqual(incidents[0].since, incidents[1].since, "the second episode has its own start");
});

test("a gap between ticks breaks the episode: unobserved minutes are not shelved minutes", () => {
  const { holdings } = holdingsOf(behind(100, 5), resolve);
  const first = advance(null, { now: T0, holdings });
  const after = advance(first.record, { now: T0 + MAX_TICK_GAP_MS + MINUTE, holdings });
  assert.equal(after.record.episodes["worker-a"].since, T0 + MAX_TICK_GAP_MS + MINUTE, "the episode began again after the gap");
  const unreadable = advance(null, { now: T0 + 40 * MINUTE, holdings });
  assert.deepEqual(unreadable.incidents, [], "no record is no history: 40 minutes is not claimed on a first tick");
});

test("holdings are per holder, and a pull request is resolved to its holder too", () => {
  const blocked = [...behind(100, 3), ...behind(200, 2, 2001), { number: 3001, reason: B4_PR(300) }];
  const { holdings, unattributed } = holdingsOf(blocked, resolve);
  assert.deepEqual(holdings.get("worker-a"), { rows: [1001, 1002, 1003, 3001], heldRows: [100] });
  assert.deepEqual(holdings.get("worker-b"), { rows: [2001, 2002], heldRows: [200] });
  assert.equal(unattributed, 0);
});

test("a shelving that names no holder is not counted, and one naming a holder nobody knows is counted as unattributed", () => {
  const blocked: Shelved[] = [{ number: 1, reason: "has no `## Open-check` -- `row-claim` refuses it" }, { number: 2, reason: B4_ROW(999) }, { number: 3, reason: B4_ROW(100) }];
  const { holdings, unattributed } = holdingsOf(blocked, resolve);
  assert.deepEqual(holdings.keys().toArray(), ["worker-a"]);
  assert.equal(unattributed, 1, "the template gap is nobody's; the unknown holder is shown, not dropped");
});

const sessionOf = (item: SessionHolder): string | null => item.session ?? null;
const closesOf = (pr: ClosingPr): number[] => pr.closes ?? [];

test("the resolver places a claimed row by its own label, a pull request by its label and Closes, and nothing else", () => {
  const resolveOpen = resolverOf({
    rows: [{ number: 100, session: "worker-a" }, { number: 101 }] as any, sessionOf, closesOf,
    prs: [{ number: 300, session: "worker-a", closes: [100] }, { number: 301, session: "worker-c" }, { number: 12, repo: "a11ign/agent-org", session: "worker-d", closes: [4602] }] as any,
  });
  assert.deepEqual(resolveOpen({ number: 100 }), { holder: "worker-a", row: 100 });
  assert.deepEqual(resolveOpen({ number: 300 }), { holder: "worker-a", row: 100 }, "a pull request stands for the row it closes");
  assert.deepEqual(resolveOpen({ number: 301 }), { holder: "worker-c", row: null });
  assert.deepEqual(resolveOpen({ number: 12, repo: "a11ign/agent-org" }), { holder: "worker-d", row: 4602 });
  assert.equal(resolveOpen({ number: 12 }), null, "a bare number is not another repository's pull request");
  assert.equal(resolveOpen({ number: 101 }), null, "a row with no session label has no holder");
  assert.equal(resolveOpen({ number: 999 }), null);
});
test("heldRefOf reads both B4 texts and nothing else", () => {
  assert.deepEqual(heldRefOf(B4_ROW(321)), { number: 321 });
  assert.deepEqual(heldRefOf(B4_PR(322)), { number: 322 });
  assert.deepEqual(heldRefOf("overlaps #12 in a11ign/agent-org, which already touches: src/x.ts"), { number: 12, repo: "a11ign/agent-org" });
  assert.equal(heldRefOf("waiting on #5 -- declared on the row"), null);
});

test("the wake text names the count and the rows", () => {
  const incident: Incident = { holder: "worker-a", since: T0, minutes: 31, rows: [1001, 1002, 1003, 1004, 1005], heldRows: [100] };
  const text = wakeText(incident);
  assert.match(text, /you are blocking 5 rows; land, split or release/);
  for (const row of incident.rows) assert.ok(text.includes(`#${row}`), `names #${row}`);
  assert.match(text, /31 minutes/);
  assert.match(rowComment(incident), /shelves 5 ready rows/);
  const order = wakeOrder(incident);
  assert.equal(order.session, "worker-a");
  assert.equal(order.subject, "row-100");
  assert.equal(order.prompt, text);
});

test("the wake text cuts a long list and says how many more", () => {
  const rows = Array.from({ length: 28 }, (_, i) => 1001 + i);
  const text = wakeText({ holder: "worker-a", since: T0, minutes: 90, rows, heldRows: [100] });
  assert.match(text, /you are blocking 28 rows/);
  assert.match(text, /\+16 more/);
});

test("the daily pass names the top blocker from a two-holder fixture, by row-minutes", () => {
  const holdings = holdingsOf([...behind(100, 6), ...behind(200, 12, 2001)], resolve).holdings;
  let record: BlockingRecord | null = null;
  for (let minute = 0; minute <= 10; minute += 1) record = advance(record, { now: T0 + minute * MINUTE, holdings }).record;
  const top = topBlocker(record!, T0 + 10 * MINUTE);
  assert.deepEqual(top, { holder: "worker-b", row: 200, rows: 12, minutes: 10, rowMinutes: 120 }, "worker-b: 12 rows x 10 minutes beats worker-a's 6 x 10");
  const flipped = holdingsOf([...behind(100, 12), ...behind(200, 6, 2001)], resolve).holdings;
  let other: BlockingRecord | null = null;
  for (let minute = 0; minute <= 10; minute += 1) other = advance(other, { now: T0 + minute * MINUTE, holdings: flipped }).record;
  assert.equal(topBlocker(other!, T0 + 10 * MINUTE)?.holder, "worker-a", "positive control: the order follows the numbers, not the holder's name");
  assert.equal(topBlocker({ at: T0, episodes: {}, samples: [] }, T0), null, "nothing shelved is null, not a holder with zero");
});

test("the top blocker counts only the last 24 hours", () => {
  const old = { at: T0 - 25 * 60 * MINUTE, holder: "worker-b", row: 200, rows: 20, minutes: 500 };
  const recent = { at: T0 - MINUTE, holder: "worker-a", row: 100, rows: 5, minutes: 2 };
  assert.equal(topBlocker({ at: T0, episodes: {}, samples: [old, recent] }, T0)?.holder, "worker-a");
});

test("the record keeps 24 hours of samples and no more, so the file does not grow for ever", () => {
  const old = { at: T0 - 25 * 60 * MINUTE, holder: "worker-b", row: 200, rows: 20, minutes: 2 };
  const { record } = advance({ at: T0 - MINUTE, episodes: {}, samples: [old] }, { now: T0, holdings: holdingsOf(behind(100, 2), resolve).holdings });
  assert.deepEqual(record.samples.map((sample) => sample.holder), ["worker-a"], "the 25-hour-old sample is dropped and this tick's is kept");
});

test("the daily report prints the top blocker line, and says so when nothing was shelved", () => {
  const holdings = holdingsOf(behind(100, 6), resolve).holdings;
  let record: BlockingRecord | null = null;
  for (let minute = 0; minute <= 10; minute += 1) record = advance(record, { now: T0 + minute * MINUTE, holdings }).record;
  const now = T0 + 10 * MINUTE;
  const reads = { merged: [], openPrs: [], journal: "", ledger: "", turns: [], handFixes: null };
  const line = (blockingRecord: string | null) => renderReport(buildReport({ ...reads, blockingRecord }, now)).split("\n").find((reportLine) => reportLine.startsWith("- Top blocker"));
  assert.match(line(JSON.stringify(record))!, /Top blocker.*worker-a.*#100.*6 rows.*10m/);
  assert.match(line(JSON.stringify({ at: now, episodes: {}, samples: [] }))!, /nothing was shelved/);
  assert.match(line(null)!, /unknown/, "an unread record is unknown, never 'nothing shelved'");
});
