/** A held pull request waiting on the asking row is no competitor for its files (#2493): each negative control stays beside the positive one. */
import { fakeRow, fakeWorld, fileOverlapReason, lookupBlockersOf, lookupOpenPrFiles, oneRepository, openPull, pr, prClosing, REGION_FILE, unreached } from "./row-claim-file-overlap-fixture.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";

const ASKING = 2399;
/**
 * A held pull request is excluded from the overlap only when every row it closes is blockedBy the asking row, since its wait on that row is no competitor for the files.
 * @param closes the row numbers the pull request declares it closes
 */
const HELD_CLOSING = (closes: number[]) => ({ ...prClosing(2376, [REGION_FILE], closes), held: true });
const UNHELD_CLOSING = (closes: number[]) => ({ ...prClosing(2376, [REGION_FILE], closes), held: false });
/**
 * `blockersOf` over a fixed table; a row not in it is a FAILED lookup (`null`), as `lookupBlockersOf` reports.
 * @param table the blockers of each row, keyed by row number
 */
const edges = (table: Record<number, number[]>) => (row: number) => table[row] ?? null;

test("#2493 THE POSITIVE: a held PR whose every closed row is blockedBy the asking row is EXCLUDED", () => {
  const { reason } = fileOverlapReason([REGION_FILE], [HELD_CLOSING([2359])],
    { rowNumber: ASKING, blockersOf: edges({ 2359: [ASKING] }) });
  assert.equal(reason, null, "#2399 sat behind #2376, which was waiting on it, until it was broken by hand");
});

test("#2493 NEGATIVE: the same held PR with NO edge still refuses", () => {
  const { reason } = fileOverlapReason([REGION_FILE], [HELD_CLOSING([2359])],
    { rowNumber: ASKING, blockersOf: edges({ 2359: [] }) });
  assert.match(reason as string, /overlaps #2376/);
});

test("#2493 NEGATIVE: an edge to a DIFFERENT row is not an edge to the asking row", () => {
  const { reason } = fileOverlapReason([REGION_FILE], [HELD_CLOSING([2359])],
    { rowNumber: ASKING, blockersOf: edges({ 2359: [2084] }) });
  assert.match(reason as string, /overlaps #2376/);
});

test("#2493 NEGATIVE: an edge but NO `hold:` label still refuses -- an unheld PR may merge first", () => {
  const { reason } = fileOverlapReason([REGION_FILE], [UNHELD_CLOSING([2359])],
    { rowNumber: ASKING, blockersOf: edges({ 2359: [ASKING] }) });
  assert.match(reason as string, /overlaps #2376/);
  const noField = fileOverlapReason([REGION_FILE], [prClosing(2376, [REGION_FILE], [2359])],
    { rowNumber: ASKING, blockersOf: edges({ 2359: [ASKING] }) });
  assert.match(noField.reason as string, /overlaps #2376/, "a PR that says nothing about a hold is not held");
});

test("#2493 NEGATIVE: a held PR that declares `Closes: none`, or closes nothing, still refuses -- `every` is " +
  "vacuously true of an empty list", () => {
  const asked: number[] = [];
  const blockersOf = (row: number) => { asked.push(row); return [ASKING]; };
  for (const closes of [[], undefined, null]) {
    const { reason } = fileOverlapReason([REGION_FILE],
      [{ ...pr(2376, [REGION_FILE]), held: true, closes } as never], { rowNumber: ASKING, blockersOf });
    assert.match(reason as string, /overlaps #2376/, `closes=${JSON.stringify(closes)}`);
  }
  assert.deepEqual(asked, [], "nothing to ask about when nothing is closed");
});

test("#2493 NEGATIVE: a held PR closing TWO rows, one without the edge, still refuses", () => {
  const { reason } = fileOverlapReason([REGION_FILE], [HELD_CLOSING([2359, 2360])],
    { rowNumber: ASKING, blockersOf: edges({ 2359: [ASKING], 2360: [2084] }) });
  assert.match(reason as string, /overlaps #2376/);
  const both = fileOverlapReason([REGION_FILE], [HELD_CLOSING([2359, 2360])],
    { rowNumber: ASKING, blockersOf: edges({ 2359: [ASKING], 2360: [ASKING, 2084] }) });
  assert.equal(both.reason, null, "the control: every closed row carrying the edge excludes it");
});

test("#2493 a FAILED lookup of a closed row's blockers reads as NOT excluded, never as excluded", () => {
  const { reason } = fileOverlapReason([REGION_FILE], [HELD_CLOSING([2359, 2360])],
    { rowNumber: ASKING, blockersOf: edges({ 2359: [ASKING] }) });
  assert.match(reason as string, /overlaps #2376/, "2360 could not be read");
});

test("#2493 no `blockersOf`, or no `rowNumber`, excludes NOTHING", () => {
  assert.match(fileOverlapReason([REGION_FILE], [HELD_CLOSING([2359])], { rowNumber: ASKING }).reason as string,
    /overlaps #2376/);
  assert.match(fileOverlapReason([REGION_FILE], [HELD_CLOSING([2359])],
    { blockersOf: edges({ 2359: [ASKING] }) }).reason as string, /overlaps #2376/);
});

test("#2493 the exclusion is PER PR: a held PR waiting on the row is skipped and a THIRD party's overlap is found", () => {
  const { reason } = fileOverlapReason([REGION_FILE], [HELD_CLOSING([2359]), pr(2500, [REGION_FILE])],
    { rowNumber: ASKING, blockersOf: edges({ 2359: [ASKING] }) });
  assert.match(reason as string, /overlaps #2500/);
});

test("#2493 no extra call: `blockersOf` is asked only for a held PR that OVERLAPS", () => {
  const asked: number[] = [];
  const blockersOf = (row: number) => { asked.push(row); return [ASKING]; };
  fileOverlapReason([REGION_FILE], [
    { ...prClosing(2376, ["elsewhere.md"], [2359]), held: true },
    prClosing(2377, [REGION_FILE], [2361]),
  ], { rowNumber: ASKING, blockersOf });
  assert.deepEqual(asked, [], "a held PR on other files, and an unheld one on this file, cost nothing");
  fileOverlapReason([REGION_FILE], [HELD_CLOSING([2359])], { rowNumber: ASKING, blockersOf });
  assert.deepEqual(asked, [2359]);
});

test("#2493 lookupOpenPrFiles reads `held` from a `hold:<session>` label and from no other", () => {
  const world = fakeWorld();
  openPull({ world, number: 1, files: ["a"], over: { labels: ["hold:product-manager"] } });
  openPull({ world, number: 2, files: ["b"], over: { labels: ["session:worker-1"] } });
  openPull({ world, number: 3, files: ["c"], over: { labels: [] } });
  assert.deepEqual(lookupOpenPrFiles({ run: unreached, log: () => {}, repos: oneRepository(world), trackerRepo: world.repo })?.map((p) => [p.number, p.held]),
    [[1, true], [2, false], [3, false]]);
});

test("#2493 lookupBlockersOf reads GitHub's `blockedBy` edge for one row, and a failed read is null", () => {
  const world = fakeWorld();
  world.rows.set(2359, fakeRow(world, 2359, { blockedBy: [2399, 7] }));
  world.rows.set(2399, fakeRow(world, 2399));
  world.rows.set(7, fakeRow(world, 7, { state: "CLOSED" }));
  world.rows.set(2360, fakeRow(world, 2360));
  const dependencies = { run: unreached, repo: world.repo };
  assert.deepEqual(lookupBlockersOf(dependencies)(2359), [2399, 7]);
  assert.deepEqual(world.calls, [`blockedByOf ${world.repo}#2359`]);
  world.failures.set("blockedByOf", new Error("boom"));
  assert.equal(lookupBlockersOf(dependencies)(2359), null);
  world.failures.clear();
  assert.deepEqual(lookupBlockersOf(dependencies)(2360), []);
});

test("#2493 END TO END through the claim's own lookup: a held PR waiting on the row is excluded with NO `blockersOf` " +
  "passed, and the blocked-by read is spent only on a held PR that overlaps", () => {
  const world = fakeWorld();
  world.rows.set(2359, fakeRow(world, 2359, { blockedBy: [ASKING] }));
  world.rows.set(2400, fakeRow(world, 2400));
  world.rows.set(ASKING, fakeRow(world, ASKING));
  openPull({ world, number: 2376, files: [REGION_FILE], over: { body: "Closes #2359", labels: ["hold:product-manager"] } });
  openPull({ world, number: 2377, files: ["elsewhere.md"], over: { body: "Closes #2400", labels: ["hold:product-manager"] } });
  openPull({ world, number: 2378, files: [REGION_FILE], over: { body: "Closes #2401", labels: [] } });
  const prs = lookupOpenPrFiles({ run: unreached, log: () => {}, repos: oneRepository(world), trackerRepo: world.repo }) ?? [];
  assert.deepEqual(world.calls, [`openPullsWithFilesOf ${world.repo}`], "the lookup itself makes no per-row read");
  assert.match(fileOverlapReason([REGION_FILE], prs, { rowNumber: ASKING }).reason as string, /overlaps #2378/,
    "the held PR waiting on the row is skipped; the UNHELD one on the same file still refuses");
  assert.deepEqual(world.calls.filter((call) => call.startsWith("blockedByOf")), [`blockedByOf ${world.repo}#2359`],
    "asked about #2376's closed row only: #2377 does not overlap and #2378 is not held");
  present(world.rows.get(2359), "the row 2359 a held pull waits on").blockedBy = [];
  assert.match(fileOverlapReason([REGION_FILE], prs, { rowNumber: ASKING }).reason as string, /overlaps #2376/);
});
