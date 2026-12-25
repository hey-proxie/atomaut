// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every source is an injected fixture; `aggregate` is a pure function and calls no `gh`
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFINITIONS, renderAggregate, type TrackerClass } from "./aggregate.ts";
import { testEach } from "../lib/test-each.ts";
import { WEEK_A, WEEK_B, assertNear, report, weekOf } from "./aggregate/aggregate-fixture.ts";

test("DEFINITIONS name the four figures of #3967, and the report prints them", () => {
  for (const name of ["BY REPOSITORY", "BEFORE AND AFTER THE MOVE", "FIRST-TURN SIZE", "TOOL-READ TOKENS"]) assert.ok(DEFINITIONS.some((line) => line.startsWith(`${name} (#3967)`)), name);
});

/** The Region of each merged row, as `readTrackers` reads it: 101 and 201 product, 102 org, 202 unclassified (its Region named no tracker). Row 301 is open, so it has no Region read. */
const TRACKERS = new Map<number, TrackerClass>([[101, "product"], [102, "org"], [201, "product"], [202, "unclassified"]]);

test("TRACKER SPLIT: a merged row's turns go to its tracker, the standing seats sit in overhead and in no class, and every turn is in exactly one part", () => {
  const week = weekOf(report({ trackerOf: TRACKERS }), WEEK_A);
  assert.deepEqual(week.mergedBy, { product: 1, org: 1, unclassified: 0 });
  assert.equal(week.spend.byTracker.product.turns, 3); assertNear(week.spend.byTracker.product.dollars, 3.5);
  assert.equal(week.spend.byTracker.org.turns, 2); assertNear(week.spend.byTracker.org.dollars, 5);
  assert.equal(week.spend.byTracker.org.unpriced, 1, "worker-102's synthetic turn is unpriced, so the org dollars are a floor");
  assert.equal(week.spend.byTracker.unclassified.turns, 0);
  assert.equal(week.spend.overhead.standingSeats.turns, 2); assertNear(week.spend.overhead.standingSeats.dollars, 6);
  assert.equal(week.spend.overhead.otherNoRow.turns, 0);
  const parts = [week.spend.byTracker.product, week.spend.byTracker.org, week.spend.byTracker.unclassified, week.spend.unmeasured, week.spend.unplaced, week.spend.overhead];
  assert.equal(parts.reduce((sum, part) => sum + part.turns, 0), week.spend.turns, "product + org + unclassified + UNMEASURED + UNPLACED + overhead is every turn of the week");
});

const WEEK_B_FIGURES = [
  { name: "the merged rows: one product, one unclassified", check: (week: any) => assert.deepEqual(week.mergedBy, { product: 1, org: 0, unclassified: 1 }) },
  { name: "product: three turns", check: (week: any) => assert.equal(week.spend.byTracker.product.turns, 3) },
  { name: "product: $10", check: (week: any) => assertNear(week.spend.byTracker.product.dollars, 10) },
  { name: "org: no turns", check: (week: any) => assert.equal(week.spend.byTracker.org.turns, 0) },
  { name: "unclassified: three turns", check: (week: any) => assert.equal(week.spend.byTracker.unclassified.turns, 3) },
  { name: "unclassified: $120", check: (week: any) => assertNear(week.spend.byTracker.unclassified.dollars, 120) },
  { name: "standing seats: four turns", check: (week: any) => assert.equal(week.spend.overhead.standingSeats.turns, 4) },
  { name: "standing seats: $0.724", check: (week: any) => assertNear(week.spend.overhead.standingSeats.dollars, 0.724) },
];

testEach("TRACKER SPLIT: week B's open row 301 has no Region read, so its turn is UNCLASSIFIED with row 202's, and the standing seats are four turns", WEEK_B_FIGURES, (c) => {
  c.check(weekOf(report({ trackerOf: TRACKERS }), WEEK_B));
});

test("TRACKER SPLIT, positive control against a ratio split: the standing seats are not shared out, so product is its own $3.5 and not $3.5 plus its ratio of the $6", () => {
  const { product } = weekOf(report({ trackerOf: TRACKERS }), WEEK_A).spend.byTracker;
  const ratioShare = 3.5 + 6 * 3.5 / 8.5;
  assert.ok(Math.abs(product.dollars - ratioShare) > 1, `product is ${product.dollars}, the ratio split's ${ratioShare}`);
  assertNear(product.dollars, 3.5);
});

test("TRACKER SPLIT, partial: a merged row whose Region is not read makes its week PARTIAL and its turns UNCLASSIFIED, never guessed", () => {
  const withoutRegion201 = new Map([...TRACKERS].filter(([row]) => row !== 201));
  const week = weekOf(report({ trackerOf: withoutRegion201 }), WEEK_B);
  assert.match(String(week.partial), /the Region of 1 of its merged rows is not read/);
  assert.equal(week.spend.byTracker.product.turns, 0, "worker-201's turns are not put with product on a guess");
  assert.equal(week.spend.byTracker.unclassified.turns, 6);
  const weekA = weekOf(report({ trackerOf: withoutRegion201 }), WEEK_A);
  assert.doesNotMatch(String(weekA.partial), /Region/, "week A's rows all have a Region");
});

test("TRACKER SPLIT: a run that does not read Regions (trackerOf not given) puts every merged row UNCLASSIFIED and names no Region gap", () => {
  const week = weekOf(report(), WEEK_A);
  assert.deepEqual(week.mergedBy, { product: 0, org: 0, unclassified: 2 });
  assert.doesNotMatch(String(week.partial), /Region/);
});

const TRACKER_LINES = [
  { name: "the by-tracker lines", pattern: /by tracker \(a merged row's Region/ },
  { name: "the standing seats of week A", pattern: /standing seats, not attributed: 2 turns/ },
  { name: "the standing seats of week B", pattern: /standing seats, not attributed: 4 turns/ },
  { name: "the identity line", pattern: /every turn of the week = product \+ org \+ unclassified \+ UNMEASURED \+ UNPLACED \+ overhead/ },
];

testEach("TRACKER SPLIT RENDER: the by-tracker lines, the standing-seats line for each week, and the identity line print", TRACKER_LINES, (c) => {
  assert.match(renderAggregate(report({ trackerOf: TRACKERS })), c.pattern);
});
