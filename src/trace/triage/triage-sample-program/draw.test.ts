/** The seeded draw of manager wakes. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { BASE,EVENTS, FROM, inOrder, MINUTE, SESSIONS, SPAN, TO, wake, WAKES } from "../triage-sample.test.support.ts";
import type { SampleLike } from "../triage-sample.types.ts";
import { drawTriageSample, MANAGERS } from "./draw.ts";
import { NO_CAUSE } from "./wake-labels.ts";

const idsOf = (sample: SampleLike) => sample.rows.map((row) => row.wakeId);

const countBy = (sample: SampleLike) => {
  const counts = new Map<string, number>();
  for (const row of sample.rows) counts.set(row.cause, (counts.get(row.cause) ?? 0) + 1);
  return counts;
};

test("the same seed over the same store draws the same sample, whatever order the store is read in", () => {
  const first = drawTriageSample({ ...BASE, seed: "4074" });
  assert.equal(first.rows.length, 20);
  assert.deepEqual(drawTriageSample({ ...BASE, seed: "4074" }), first, "positive control: a second run is identical, rows AND their order");
  const backwards = drawTriageSample({ ...BASE, events: EVENTS.toReversed(), seed: "4074" });
  assert.deepEqual(idsOf(backwards), idsOf(first), "a store read backwards draws the same wakes in the same order");
});

test("a different seed draws a different set", () => {
  const drawnA = new Set(idsOf(drawTriageSample({ ...BASE, seed: "4074" })));
  const drawnB = new Set(idsOf(drawTriageSample({ ...BASE, seed: "4075" })));
  assert.notDeepEqual([...drawnA].toSorted(inOrder), [...drawnB].toSorted(inOrder), "negative control: another seed is another set");
  assert.ok(!drawnA.isSubsetOf(drawnB), "at least one wake differs");
});

test("every cause with a wake appears, and the places are shared as computed by hand", () => {
  const sample = drawTriageSample({ ...BASE, seed: "4074" });
  assert.deepEqual([...countBy(sample)].toSorted(inOrder), [["answer-owed", 9], ["chairman-blocked", 1], ["org-health", 5], ["pr-checks-failing", 3], ["trunk-red", 1], [NO_CAUSE, 1]].toSorted(inOrder));
  assert.equal(sample.rows.length, 20);
  assert.equal(sample.population, 216);
  for (const stratum of sample.strata) assert.ok(stratum.drawn >= 1, `${stratum.cause} appears`);
});

test("a cause with fewer wakes than its share contributes all of them, and never the same wake twice", () => {
  const sample = drawTriageSample({ ...BASE, seed: "4074", size: 151 });
  assert.deepEqual([...countBy(sample)].toSorted(inOrder), [["answer-owed", 82], ["chairman-blocked", 2], ["org-health", 42], ["pr-checks-failing", 21], ["trunk-red", 1], [NO_CAUSE, 3]].toSorted(inOrder));
  const all = (cause: string) => WAKES.filter((one) => (one.cause ?? NO_CAUSE) === cause).map((one) => one.id).toSorted(inOrder);
  for (const cause of ["trunk-red", "chairman-blocked", NO_CAUSE]) {
    assert.deepEqual(sample.rows.filter((row) => row.cause === cause).map((row) => row.wakeId).toSorted(inOrder), all(cause), `${cause}: every wake is drawn`);
  }
  assert.equal(new Set(idsOf(sample)).size, sample.rows.length, "no wake is drawn twice");
  assert.ok(sample.rows.filter((row) => row.cause === "answer-owed").length < 120, "negative control: a common cause is only SAMPLED");
});

test("the window is from-inclusive to-exclusive and only the three managers' wakes count", () => {
  const edge = [wake({ cause: "edge-in", at: 0 }), wake({ cause: "edge-out", at: SPAN }), wake({ cause: "worker-cause", session: "worker-4074", at: MINUTE }), wake({ cause: "before", at: -MINUTE })];
  const sample = drawTriageSample({ ...BASE, events: [...EVENTS, ...edge], seed: "4074", size: 50 });
  const causes = new Set(sample.rows.map((row) => row.cause));
  assert.ok(causes.has("edge-in"), "positive control: a wake AT `from` is in");
  for (const out of ["edge-out", "worker-cause", "before"]) assert.ok(!causes.has(out), `${out} is outside the population`);
  assert.deepEqual(MANAGERS, SESSIONS);
});

test("the order of the rows says nothing about their cause: it is a seeded shuffle, not grouped", () => {
  const rows = drawTriageSample({ ...BASE, seed: "4074" }).rows;
  assert.deepEqual(rows.map((row) => row.n), Array.from({ length: 20 }, (_, i) => i + 1));
  const runs = rows.filter((row, i) => i > 0 && row.cause !== rows[i - 1].cause).length;
  assert.ok(runs > 6, `the causes alternate (${runs} changes of cause in 20 rows); a grouped list would change cause 5 times`);
});

test("it refuses what it cannot do honestly", () => {
  assert.throws(() => drawTriageSample({ ...BASE, seed: "" }), /seed is required/);
  assert.throws(() => drawTriageSample({ ...BASE, seed: "1", size: 0 }), /positive integer/);
  assert.throws(() => drawTriageSample({ ...BASE, seed: "1", from: TO, to: FROM }), /window is empty/);
  assert.throws(() => drawTriageSample({ ...BASE, events: [], seed: "1" }), /no manager wake/);
  assert.throws(() => drawTriageSample({ ...BASE, seed: "1", size: 5 }), /6 causes .* only 5 places/, "positive control: 6 causes fit 6 places");
  assert.equal(drawTriageSample({ ...BASE, seed: "1", size: 6 }).rows.length, 6);
});

test("--cause restricts the draw to the named classes, and a name no wake carries is refused, not drawn as an empty sample", () => {
  const named = ["answer-owed", "org-health"];
  const sample = drawTriageSample({ ...BASE, seed: "4074", causes: named });
  assert.equal(sample.rows.length, 20);
  assert.ok(sample.rows.every((row) => named.includes(row.cause)), "every drawn wake is one of the named classes");
  assert.ok(drawTriageSample({ ...BASE, seed: "4074" }).rows.some((row) => !named.includes(row.cause)), "control: unrestricted, the same seed reaches the other classes");
  assert.deepEqual(sample.causes, named);
  assert.throws(() => drawTriageSample({ ...BASE, seed: "4074", causes: ["answer-owd"] }), /no manager wake in the window has cause answer-owd/, "a typo draws nothing, so it must say so");
});
