// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every source is an injected fixture; `aggregate` is a pure function and calls no `gh`
import assert from "node:assert/strict";
import { test } from "node:test";
import { aggregate, compareWeeks, DEFINITIONS, nearestRank, NOT_DERIVABLE, NOT_HELD, renderAggregate, weekStart } from "../aggregate.ts";
import { ROW_REPO, at, WEEK_A, WEEK_B, NOW, HELD_FROM, assertNear, turn, wake, pull, PULLS, EVENTS, report, weekOf, reading, present } from "./aggregate-fixture.ts";
import type { AnyRowEntry, IdEntry, NumberedRow, OverheadSessionFigures, SessionNamed, StringIdEntry, TokenEntry, WakeDifferenceEntry, WakeRowEntry } from "./weekly-figures.types.ts";

const eventsFor = (order: any[]) => order.map((row: number) => turn({ when: "2026-09-22T10:00:00Z", session: `worker-${row}`, row, cost: row === 511 ? 9 : 1, tokens: [1, 1, 1, 0] }));

test("WEEKS: Monday 00:00 UTC, and the two weeks of the fixture are the two the test names", () => {
  assert.equal(weekStart(at("2026-09-27T23:59:59Z")), WEEK_A);
  assert.equal(weekStart(at("2026-09-28T00:00:00Z")), WEEK_B);
  assert.deepEqual(report().weeks.map((week) => week.start).slice(0, 2), [WEEK_A, WEEK_B]);
  assert.equal(nearestRank([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90), 9);
  assert.equal(nearestRank([], 50), null, "no rows is no figure, not 0");
});

test("PER ROW: p50 and p90 of dollars and tokens, EACH WEEK ITS OWN (positive control: pooled, A's p50 would be 5 and B's 10)", () => {
  const weekAPerRow = weekOf(report(), WEEK_A).perRow;
  const weekBPerRow = weekOf(report(), WEEK_B).perRow;
  assert.deepEqual([weekAPerRow.dollars.n, weekAPerRow.dollars.p50, weekAPerRow.dollars.p90], [2, 3.5, 5]);
  assertNear((weekBPerRow.dollars.p50), 10);
  assertNear((weekBPerRow.dollars.p90), 20);
  assert.deepEqual([weekAPerRow.tokens.p50, weekAPerRow.tokens.p90], [540, 2090]);
  assert.notEqual(weekAPerRow.dollars.p50, weekBPerRow.dollars.p50);
});

test("OPEN ROW: in its own list and in NO average (positive control: row 301 is $100, and p90 of week B is 20, not 100)", () => {
  const result = report();
  assert.deepEqual(result.open.map((row) => [row.row, row.status, row.dollars]), [[301, "open", 100]]);
  assert.deepEqual(result.outside, [], "every other row with turns is merged in the reading");
  const outside = report({ openRows: [] });
  assert.deepEqual([outside.open.length, outside.outside.map((row) => row.row)], [0, [301]]);
  assert.equal(report({ openRows: undefined }).openKnown, false, "unasked is not 'none are open'");
  for (const week of result.weeks) assert.ok(week.rows.every((row) => row.row !== 301), "an open row is not among the merged rows");
  assert.equal(weekOf(result, WEEK_B).perRow.rows, 2);
  assert.ok((weekOf(result, WEEK_B).perRow.dollars.p90) < 21);
  assert.ok(weekOf(result, WEEK_B).spend.dollars > 100);
});

test("FLOOR: a row with an unpriced turn is marked and its dollars are the priced part; a row with no priced turn has NO dollar figure", () => {
  const rows = weekOf(report(), WEEK_A).rows;
  const flagged = rows.find((row: NumberedRow) => row.row === 102);
  assert.deepEqual([flagged.dollars, flagged.floor, flagged.unpriced], [5, true, 1]);
  assert.equal(rows.find((row: NumberedRow) => row.row === 101).floor, false);
  const onlyUnpriced = aggregate({
    events: [turn({ when: "2026-09-22T10:00:00Z", session: "worker-9", row: 9, cost: null, model: "<synthetic>" })], pulls: [pull({ number: 1, row: 9, openedIso: "2026-09-21T10:00:00Z", mergedIso: "2026-09-23T10:00:00Z" })],
    rowRepo: ROW_REPO, now: NOW, since: WEEK_A, held: { from: HELD_FROM, basis: "t" },
  });
  const row9 = weekOf(onlyUnpriced, WEEK_A).rows[0];
  assert.deepEqual([row9.dollars, row9.held, row9.tokens], [null, true, 3]);
  assert.equal(weekOf(onlyUnpriced, WEEK_A).perRow.noPrice, 1);
});

test("NO TURN HELD: a merged row with no turn in the store has no figure (never 0 dollars) and is counted apart", () => {
  const empty = aggregate({ events: [], pulls: [pull({ number: 1, row: 7, openedIso: "2026-09-21T10:00:00Z", mergedIso: "2026-09-23T10:00:00Z" })], rowRepo: ROW_REPO, now: NOW, since: WEEK_A, held: { from: HELD_FROM, basis: "t" } });
  const week = weekOf(empty, WEEK_A);
  assert.deepEqual([week.rows[0].dollars, week.rows[0].tokens, week.perRow.noTurns, week.perRow.dollars.p50], [null, null, 1, null]);
});

test("WALL-CLOCK: first claim to merge, per row; a row with no claim record has none and is counted", () => {
  const weekA = weekOf(report(), WEEK_A);
  assert.equal(weekA.rows.find((row: NumberedRow) => row.row === 101).wallClockMs, at("2026-09-23T10:00:00Z") - at("2026-09-22T08:00:00Z"));
  const hour = 60 * 60 * 1000;
  assert.deepEqual([weekA.perRow.wallClock.n, weekA.perRow.noClaim, weekA.perRow.wallClock.p50 / hour], [2, 0, 26]);
  const unclaimed = weekOf(report({ events: EVENTS.filter((event) => !(event.kind === "claimed" && event.row === 101)) }), WEEK_A);
  assert.deepEqual([unclaimed.perRow.wallClock.n, unclaimed.perRow.noClaim], [1, 1]);
});

test("OVERHEAD: turns naming no row, with each standing session on its own line; a turn that wrote to a row is on the row", () => {
  const { overhead } = weekOf(report(), WEEK_A).spend;
  assert.equal(overhead.dollars, 6);
  assert.equal(overhead.tokens, 1340);
  assertNear((overhead.share.dollars), 6 / 15.5);
  assertNear((overhead.share.tokens), 1340 / 4090);
  assert.deepEqual(overhead.bySession.map((own: OverheadSessionFigures) => [own.session, own.turns, own.dollars, own.onRows.turns, own.onRows.dollars]), [["ceo", 1, 4, 0, 0], ["product-manager", 1, 2, 1, 0.5]]);
});

test("UNMEASURED: a session no order named, and a transcript that could not be read, are NOT overhead (positive control: the overhead above is 6, not 7)", () => {
  const { spend } = weekOf(report(), WEEK_A);
  assert.deepEqual([spend.unmeasured.turns, spend.unmeasured.dollars], [1, 1]);
  assert.deepEqual(spend.unmeasured.unreadableTranscripts, ["/x/broken.jsonl"]);
  assert.ok(spend.overhead.bySession.every((own: SessionNamed) => !own.session.startsWith("unnamed:")));
});

test("CACHE-READ SHARE: cacheRead over the input side, against a hand-computed value", () => {
  const { cacheRead } = weekOf(report(), WEEK_A).spend;
  assert.deepEqual([cacheRead.cacheRead, cacheRead.inputSide], [3700, 3885]);
  assertNear((cacheRead.share), 3700 / 3885);
});

test("REPEAT CLASSES: each class's count and dollars, each turn priced once, and the two that have no dollars say why", () => {
  const { classes, total } = weekOf(report(), WEEK_B).repeats;
  const byId = Object.fromEntries(classes.map((entry: IdEntry) => [entry.id, entry]));
  assert.deepEqual([byId.redelivered.count, byId.redelivered.dollars], [1, 0.5]);
  assert.equal(byId.preamble.count, 3);
  assertNear((byId.preamble.dollars), 0.012);
  assert.equal(byId.preamble.tokens, 101000);
  assert.deepEqual([byId.rereview.count, byId.rereview.dollars], [1, 0.3]);
  assert.deepEqual([byId.requeue.count, byId.requeue.dollars], [1, 0.4]);
  assert.equal(byId.compaction.count, 1);
  assertNear((byId.compaction.dollars), 0.006);
  assert.deepEqual([byId["ci-rerun"].count, byId["ci-rerun"].dollars, byId["ci-rerun"].ms], [1, NOT_DERIVABLE, 15 * 60 * 1000]);
  assert.deepEqual([byId.deferred.count, byId.deferred.dollars], [0, NOT_HELD]);
  assertNear(total.dollars, 0.5 + 0.012 + 0.3 + 0.4 + 0.006);
  assert.equal(total.tokens, classes.reduce((sum: any, entry: TokenEntry) => sum + entry.tokens, 0), "the headline's tokens are every class's, the not-derivable ones too");
  assert.equal(byId.compaction.unmeasured, 1);
  assert.equal(total.floor, true);
});

test("REPEAT CLASSES: a class whose turns are all unpriced is not derivable (never 0), and the week before has none of week B's repeats", () => {
  const unpriced = EVENTS.map((event) => (event.id === present(EVENTS.find((candidate) => candidate.kind === "turn" && candidate.wakeId === "wake:pm:2")).id ? { ...event, model: "<synthetic>", costUsd: null } : event));
  const { classes, total } = weekOf(report({ events: unpriced }), WEEK_B).repeats;
  assert.deepEqual([classes[0].dollars, classes[0].floor, classes[0].unpriced, classes[0].count], [NOT_DERIVABLE, true, 1, 1]);
  assert.equal(total.floor, true);
  assert.equal(weekOf(report(), WEEK_A).repeats.classes.find((entry: StringIdEntry) => entry.id === "redelivered").count, 0);
});

test("TOP TEN: the ten dearest rows of a week, ties broken the same way twice and whatever order the rows arrive in", () => {
  const rows = Array.from({ length: 12 }, (_, index) => 500 + index);
  const run = (order: any[]) => aggregate({
    events: eventsFor(order), pulls: order.map((row: number) => pull({ number: row + 1000, row: row, openedIso: "2026-09-21T10:00:00Z", mergedIso: "2026-09-23T10:00:00Z" })), rowRepo: ROW_REPO, now: NOW, since: WEEK_A, held: { from: HELD_FROM, basis: "t" },
  });
  const first = weekOf(run(rows), WEEK_A).dearest.map((row: AnyRowEntry) => row.row);
  const second = weekOf(run([...rows].toReversed()), WEEK_A).dearest.map((row: AnyRowEntry) => row.row);
  assert.deepEqual(first, [511, 500, 501, 502, 503, 504, 505, 506, 507, 508]);
  assert.deepEqual(second, first);
});

test("WAKES: the rows the store and wakes-per-row agree on, and a reason for each that they do not (positive control: no reason is empty)", () => {
  const weekAWakes = weekOf(report(), WEEK_A).wakes;
  assert.deepEqual([weekAWakes.rows, weekAWakes.agree], [2, 1]);
  assert.deepEqual(weekAWakes.differ.map((entry: WakeDifferenceEntry) => [entry.row, entry.store, entry.wakesPerRow]), [[102, 2, 3]]);
  assert.match(weekAWakes.differ[0].reason, /^the store starts at its ingest window/);
  const weekBWakes = weekOf(report(), WEEK_B).wakes;
  assert.deepEqual(weekBWakes.differ.map((entry: WakeRowEntry) => [entry.row, entry.wakesPerRow]), [[201, null], [202, 1]]);
  assert.match(weekBWakes.differ[0].reason, /UNMEASURED \(worker-201: a transcript is unreadable\)/);
  assert.match(weekBWakes.differ[1].reason, /^UNEXPLAINED: the store holds 2 wakes and wakes-per-row 1/);
  for (const week of [weekAWakes, weekBWakes]) for (const entry of week.differ) assert.ok(entry.reason.length > 0, `row ${entry.row} differs with no explanation`);
});

test("WAKES: a reviewer's wakes count only inside its pull request's open-to-merge window, as wakes-per-row places them", () => {
  const inside = wake({ id: "wake:r:1", when: "2026-09-22T10:00:00Z", session: "reviewer-1101", causeKey: "reviewer-1101/x/pr-1101", extra: { pr: 1101 } });
  const outside = wake({ id: "wake:r:2", when: "2026-09-26T10:00:00Z", session: "reviewer-1101", causeKey: "reviewer-1101/x/pr-1101", extra: { pr: 1101 } });
  const result = aggregate({
    events: [inside, outside], pulls: [PULLS[0]], rowRepo: ROW_REPO, now: NOW, since: WEEK_A, held: { from: HELD_FROM, basis: "t" },
    readings: new Map([[WEEK_A, [reading({ row: 101, measured: true, wakes: 1 })]]]),
  });
  assert.deepEqual([weekOf(result, WEEK_A).wakes.agree, weekOf(result, WEEK_A).wakes.differ.length], [1, 0]);
});

test("PARTIAL: a week the store holds only part of, or that is not over, is marked and left out of the comparison", () => {
  const whole = report();
  assert.deepEqual(whole.weeks.slice(0, 2).map((week) => week.partial), [null, null]);
  assert.equal(compareWeeks(whole.weeks).length, 1, "A and B are complete, so B is compared with A");
  const late = report({ held: { from: at("2026-09-24T00:00:00Z"), basis: "ingest window" } });
  assert.match(weekOf(late, WEEK_A).partial, /^the store holds transcripts only from 2026-09-24/);
  assert.equal(weekOf(late, WEEK_B).partial, null);
  assert.equal(compareWeeks(late.weeks).length, 0, "a partial week is not compared");
  const current = report({ now: at("2026-10-02T00:00:00Z") });
  assert.equal(weekOf(current, WEEK_B).partial, "the week is not over");
  assert.equal(compareWeeks(current.weeks).length, 0);
});

test("UNREAD GITHUB: a week holding a merged row whose GitHub events the run did not reach is PARTIAL and not compared, and says how many", () => {
  const short = report({ unreadRows: [101, 102] });
  assert.match(weekOf(short, WEEK_A).partial, /^GitHub's events are not yet read for 2 of its merged rows/);
  assert.equal(weekOf(short, WEEK_B).partial, null);
  assert.equal(compareWeeks(short.weeks).length, 0, "A is partial, so B has nothing complete to be compared with");
  assert.equal(weekOf(report({ unreadRows: [999] }), WEEK_A).partial, null, "a row of no week of the report changes nothing");
  const both = report({ now: at("2026-10-02T00:00:00Z"), unreadRows: [201] });
  assert.match(weekOf(both, WEEK_B).partial, /^the week is not over; GitHub's events are not yet read for 1 of its merged rows/);
  assert.match(renderAggregate(both), /re-reviews\s+1\s+\$0\.3000, 3 tokens\s+\[FLOOR: GitHub unread for 1 rows of this week\]/);
  assert.doesNotMatch(renderAggregate(report()), /FLOOR: GitHub unread/);
});

test("RENDER: the definitions are printed once at the top, and a class with no derivation prints its words, never 0", () => {
  const text = renderAggregate(report());
  assert.ok(text.indexOf("DEFINITIONS") < text.indexOf("WEEK 2026-09-21"));
  for (const line of DEFINITIONS) assert.ok(text.includes(line), `missing definition: ${line.slice(0, 40)}`);
  assert.equal(text.split("DEFINITIONS").length, 2, "printed once");
  assert.match(text, /CI re-runs\s+1\s+dollars: not derivable, 0 tokens, 0\.3h of runner time/);
  assert.match(text, /deferred waits\s+0\s+dollars: not held, 0 tokens/);
  assert.match(text, /UNEXPLAINED: the store holds N wakes and wakes-per-row M: #202 \(2 v 1\)/);
  assert.match(text, /OPEN ROWS, in no average \(1\)/);
  assert.match(text, /models with no price, by turns: <synthetic> 1/);
  assert.match(text, /1 rows -- the store starts at its ingest window.*: #102 \(2 v 3\)/);
  assert.match(text, /PARTIAL|complete/);
});
