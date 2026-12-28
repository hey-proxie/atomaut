/** A row's own pull request is not a competitor for its files: `Closes #<row>` excludes it, a bare mention does not (#2101). */
import { declaredClosedRows, fakeWorld, fileOverlapReason, lookupOpenPrFiles, oneRepository, openPull, pr, prClosing, REGION_FILE, unreached } from "./row-claim-file-overlap-fixture.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

test("#2101 THE POSITIVE: a PR declaring `Closes #<row>` does NOT block that row's claim", () => {
  const { reason } = fileOverlapReason([REGION_FILE], [prClosing(2077, [REGION_FILE], [2076])],
    { rowNumber: 2076 });
  assert.equal(reason, null, "#2076 was unclaimable by everybody behind #2077, which WAS #2076's work");
});

test("#2101 NEGATIVE 1: a PR touching the same file that declares NOTHING still refuses, naming PR and file", () => {
  const { reason } = fileOverlapReason([REGION_FILE], [pr(2077, [REGION_FILE])], { rowNumber: 2076 });
  assert.match(reason as string, /overlaps #2077, which already touches: \.claude\/rules\/agent-practices\.md/);
});

test("#2101 NEGATIVE 2: a PR touching the same file that declares ANOTHER row still refuses", () => {
  const { reason } = fileOverlapReason([REGION_FILE], [prClosing(2077, [REGION_FILE], [2084])],
    { rowNumber: 2076 });
  assert.match(reason as string, /overlaps #2077, which already touches: \.claude\/rules\/agent-practices\.md/);
});

test("#2101 NEGATIVE 3: no `rowNumber` at all excludes NOTHING -- every caller that cannot say which row " +
  "it is asking for gets the unconditional B4 of before", () => {
  const { reason } = fileOverlapReason([REGION_FILE], [prClosing(2077, [REGION_FILE], [2076])]);
  assert.match(reason as string, /overlaps #2077/,
    "a declaration is only ever read against a row number the caller supplied");
});

test("#2101 the exclusion is PER PR, not per call -- the row's own PR is skipped and a THIRD party's " +
  "overlap on the same file is still found", () => {
  const { reason } = fileOverlapReason([REGION_FILE], [
    prClosing(2077, [REGION_FILE], [2076]),
    pr(2084, [REGION_FILE]),
  ], { rowNumber: 2076 });
  assert.match(reason as string, /overlaps #2084/, "skipping one PR must not end the walk");
});

test("#2101 a row's own PR is excluded BEFORE #1419's comparability refusal -- a truncated list on its " +
  "own PR must not deadlock the row by the other door", () => {
  const { reason } = fileOverlapReason([REGION_FILE],
    [{ number: 2077, files: [REGION_FILE], changedFiles: 113, closes: [2076] }], { rowNumber: 2076 });
  assert.equal(reason, null);
});

test("#2101 a row's own PR reading ZERO files is not reported as an empty-list note either -- there is " +
  "nothing to compare with one's own work", () => {
  const { reason, emptyOtherPrs } = fileOverlapReason([REGION_FILE],
    [prClosing(2077, [], [2076])], { rowNumber: 2076 });
  assert.deepEqual({ reason, emptyOtherPrs }, { reason: null, emptyOtherPrs: [] });
});

test("#2101 a single declared row may be written bare, the way a row's own Open-check writes it", () => {
  const own = { number: 2077, files: [REGION_FILE], changedFiles: 1, closes: 2076 };
  assert.equal(fileOverlapReason([REGION_FILE], [own as never], { rowNumber: 2076 }).reason, null);
  assert.match(fileOverlapReason([REGION_FILE], [own as never], { rowNumber: 2084 }).reason as string,
    /overlaps #2077/, "the bare form is read as a declaration, not as a blanket exclusion");
});

test("#2101 declaredClosedRows reads B7's own declaration, and returns [] for every shape that is not a closure", () => {
  assert.deepEqual(declaredClosedRows("Closes #2076"), [2076]);
  assert.deepEqual(declaredClosedRows("Closes #2076, #2084"), [2076, 2084]);
  assert.deepEqual(declaredClosedRows("Closes: none -- a trunk revert"), [],
    "an opt-out declares no row, so it can never exclude one");
  assert.deepEqual(declaredClosedRows("A body that says nothing about closing anything."), []);
  assert.deepEqual(declaredClosedRows("Closes #abc"), [], "MALFORMED excludes nothing");
  assert.deepEqual(declaredClosedRows(undefined), []);
});

test("#2101 A BARE MENTION IS NEVER A CLOSURE -- `See #2076 for context` in a PR body must not make that " +
  "PR #2076's own work and let it through B4", () => {
  assert.deepEqual(declaredClosedRows("See #2076 for context."), []);
  const { reason } = fileOverlapReason([REGION_FILE],
    [prClosing(2077, [REGION_FILE], declaredClosedRows("See #2076 for context."))], { rowNumber: 2076 });
  assert.match(reason as string, /overlaps #2077/);
});

test("#2101 THE LOOKUP READS `body` ON THE READ IT ALREADY MAKES, never a second one, and hands the rule " +
  "the declared rows", () => {
  const world = fakeWorld();
  openPull({ world, number: 2077, files: [REGION_FILE], over: { body: "Closes #2076\n" } });
  openPull({ world, number: 2084, files: [REGION_FILE], over: { body: "Closes: none -- unrelated" } });
  const others = lookupOpenPrFiles({ run: unreached, log: () => {}, repos: oneRepository(world), trackerRepo: world.repo });
  assert.deepEqual(world.calls, [`openPullsWithFilesOf ${world.repo}`], "one read of the open pull requests, `body` among what it returns");
  assert.deepEqual(others?.map((o) => o.closes), [[2076], []]);
  assert.match(fileOverlapReason([REGION_FILE], others ?? [], { rowNumber: 2076 }).reason as string,
    /overlaps #2084/, "its own #2077 is excluded; #2084, which declares nothing, is not");
});
