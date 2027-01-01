/**
 * The shadow report's replay (HEY-643), on a fixture whose figures are worked out by hand.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { MergedPull } from "../plugins/contracts/code-host-merged-pulls.types.ts";
import type { DayCache } from "../ticket-mode/retro-figures/day-cache.types.ts";
import { historyOf, pullsOf, shadowOf } from "./shadow.ts";
import { shadowText } from "./shadow-text.ts";

const at = (minute: number): string => new Date(Date.UTC(2026, 11, 20, 10, minute)).toISOString();

const removed = (minute: number, reason = "failed_checks") => ({ at: at(minute), reason, by: null, groupCommit: null });

/** Pull request `number`, approved at the minute `approved` and merged ten minutes later, `over` replacing any of that. */
const pull = (number: number, approved: number, over: Partial<MergedPull> = {}): MergedPull => ({
  url: `https://github.com/o/one/pull/${number}`, repository: "o/one", number, openedAt: at(0), mergedAt: at(approved + 10), firstReviewAt: null, approvedAt: at(approved), removals: [], ...over,
});

const OWN_FILES = new Map([[1, ["a.ts"]], [2, ["b.ts"]], [3, ["c.ts"]]]);

/** The replay of `pulls` with their `files`. */
const shadowed = (pulls: readonly MergedPull[], files: ReadonlyMap<number, readonly string[]> = OWN_FILES) => {
  const history = historyOf(pulls, files);
  assert.ok(history);
  return shadowOf(history);
};

/** Three changes at once, and one removal of #2 for failed checks, whose attempt arrived with them. */
const TOGETHER = [pull(1, 0), pull(2, 0, { removals: [removed(10)], mergedAt: at(60) }), pull(3, 0)];

test("a history holds each approval as an arrival, each removal for failed checks as an attempt a run earlier, and what a run takes", () => {
  const history = historyOf([...TOGETHER, pull(4, 0, { approvedAt: null, mergedAt: at(999) }), pull(5, 100, { removals: [removed(105, "manual")], mergedAt: at(190) })], OWN_FILES);
  assert.ok(history);
  assert.equal(history.runMinutes, 10);
  assert.equal(history.unapproved, 1);
  assert.deepEqual(history.measured, { samples: 4, median: 35, p90: 90 });
  assert.deepEqual(history.merged.map(({ files }) => files), [["a.ts"], ["b.ts"], ["c.ts"], null]);
  assert.deepEqual(history.failed, [{ at: history.merged[0].at, files: ["b.ts"], failing: "alone" }]);
});

test("a history with no run to time is none", () => {
  const troubled = pull(1, 0, { removals: [removed(5)] });
  assert.equal(historyOf([troubled], OWN_FILES), null);
});

test("groups of up to three take fewer runs and land sooner than one at a time", () => {
  const { noInteraction, rate } = shadowed(TOGETHER);
  assert.equal(rate, 1 / 3);
  assert.deepEqual(noInteraction.oneAtATime, { landed: 3, returned: 1, runs: 4, runHours: 4 / 6, landedPerRunHour: 4.5, delay: { median: 20, p90: 30 } });
  assert.deepEqual(noInteraction.grouped, { landed: 3, returned: 1, runs: 2, runHours: 2 / 6, landedPerRunHour: 9, delay: { median: 10, p90: 10 } });
});

test("changes that share a file, or whose files were not read, are not grouped", () => {
  const runsWith = (files: Map<number, readonly string[]>): number => shadowed(TOGETHER, files).noInteraction.grouped.runs;
  assert.equal(runsWith(new Map([...OWN_FILES, [2, ["a.ts"]]])), 3);
  assert.equal(runsWith(new Map()), 4);
});

test("an attempt that fails only with the change before it costs a group more runs and more delay than one at a time", () => {
  const apart = [pull(1, 0), pull(2, 100, { removals: [removed(105)], mergedAt: at(190) }), pull(3, 200)];
  const { interaction } = shadowed(apart);
  assert.equal(interaction.oneAtATime.returned, 2);
  assert.equal(interaction.grouped.returned, 2);
  assert.equal(interaction.oneAtATime.runs, 5);
  assert.equal(interaction.grouped.runs, 6);
  assert.equal(interaction.oneAtATime.delay.p90, 15);
  assert.equal(interaction.grouped.delay.p90, 30);
});

/** How many attempts the interaction adds to a history of `merged` changes and `failures` failed attempts. */
function added(merged: number, failures: number): number {
  const removals = Array.from({ length: failures }, () => removed(5));
  const later = Array.from({ length: merged - 1 }, (_, index) => pull(index + 1, (index + 1) * 100));
  const { noInteraction, interaction } = shadowed([pull(0, 0, { removals, mergedAt: at(60) }), ...later], new Map());
  return interaction.oneAtATime.returned - noInteraction.oneAtATime.returned;
}

test("as many attempts are added as failed, however the share of them rounds, and more than one to a change when there are more", () => {
  assert.equal(added(49, 1), 1);
  assert.equal(added(2, 3), 3);
});

test("an interacting attempt takes a partner whose files are known, so a group can hold both", () => {
  const apart = [pull(1, 0), pull(2, 100), pull(3, 200, { removals: [removed(205)], mergedAt: at(290) })];
  const { interaction } = shadowed(apart, new Map([[2, ["b.ts"]]]));
  assert.equal(interaction.grouped.runs - interaction.oneAtATime.runs, 1);
});

test("the replay puts arrivals in the order of their minutes, so a failed attempt older than a change is tested before it arrives", () => {
  const later = [pull(1, 100), pull(2, 200, { removals: [removed(50)], mergedAt: at(290) })];
  const { noInteraction } = shadowed(later);
  assert.deepEqual(noInteraction.grouped, { landed: 2, returned: 1, runs: 3, runHours: 0.5, landedPerRunHour: 4, delay: { median: 10, p90: 10 } });
});

/**
 * Four changes of one minute, of which #1 failed twice, much later. #2 and #4 each get a partner, so the queue is 1, 2, X, 3, 4, Y.
 * The first group takes 7 runs to return X, and [1, 2, 3] lands at minute 80. [4, Y] takes 4 runs to return Y, #4 lands at 110,
 * and the two recorded failures then take a run each.
 */
const SAME_MINUTE = [pull(1, 0, { removals: [removed(1005), removed(2005)], mergedAt: at(3000) }), pull(2, 0), pull(3, 0), pull(4, 0)];

test("an interacting attempt follows its partner directly among changes of the same minute", () => {
  const { interaction } = shadowed(SAME_MINUTE, new Map([1, 2, 3, 4].map((number) => [number, [`${number}.ts`]])));
  assert.deepEqual([interaction.grouped.runs, interaction.grouped.delay.p90], [13, 110]);
});

test("the pull requests of a repository are read in the order of their days", () => {
  const days: DayCache = { "2026-12-21": { "o/one": [pull(2, 0)] }, "2026-12-20": { "o/one": [pull(1, 0)] }, "2026-12-22": { "o/two": [pull(9, 0)] } };
  assert.deepEqual(pullsOf(days, "o/one").map(({ number }) => number), [1, 2]);
});

test("the report says what was replayed, both rules under both ends of the range, and runner minutes only when a group's were read", () => {
  const shadow = shadowed(TOGETHER);
  const text = shadowText(shadow, 50).join("\n");
  assert.match(text, /replayed: 3 merged pull requests and 1 failed attempts .*, 0 left out/);
  assert.match(text, /one run takes 10\.0 min and 50 runner minutes/);
  assert.match(text, /files read for 3 of 3/);
  assert.match(text, /measured, the queue as it is: approval to merged median 10\.0 min, p90 60\.0 min/);
  assert.match(text, /no two changes fail together:\n {4}one at a time: landed 3, returned 1, 4 runs, 200 runner minutes, 0\.7 h of runs, 4\.5 landed per hour of runs, arrival to landing median 20\.0 min, p90 30\.0 min\n {4}up to three: landed 3, returned 1, 2 runs, 100 runner minutes/);
  assert.match(text, /as many attempts again fail only together, 33\.3% of merged pull requests:\n {4}one at a time:/);
  assert.match(shadowText(shadow, null).join("\n"), /up to three: landed 3, returned 1, 2 runs, runner minutes not read,/);
});
