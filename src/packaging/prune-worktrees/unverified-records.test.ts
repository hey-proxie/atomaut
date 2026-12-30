import { buildRecordsFixture, LONG_AFTER, plantRecord, pruneWorktrees, RECORDS, withRemoved } from "./prune-worktrees-fixture.ts";

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { formatAppliedReport, unverifiedRecords } from "../../prune-worktrees/prune-worktrees-program.ts";
import type { StatedRefusal } from "./owner-holds.types.ts";

afterEach(() => forgetActivation());

testEach("#1373: three runs/ records ABSENT from the primary refuse the removal, naming 3 -- and all three survive", [
  {
    name: "ABSENT from the primary",
    primary: [],
    removedMessage: "a worktree holding the only copies of three records must not be removed",
    reason: /holds 3 of 3 runs\/ file\(s\)/,
  },
  {
    name: "THE INCIDENT'S SHAPE: an EMPTY reading on both sides never matches -- refused, never removed",
    primary: RECORDS,
    hash: () => "",
    removedMessage: "two EMPTY readings compared equal must never authorise a removal",
    reason: /holds 3 of 3 runs\/ file\(s\) not present, with a matching NON-EMPTY sha256/,
  },
], (testCase) => {
  const { root, worktree } = buildRecordsFixture(RECORDS);
  withRemoved([root], () => {
    for (const file of testCase.primary) plantRecord(root, file);
    const report = pruneWorktrees(root, { now: LONG_AFTER(), hash: testCase.hash });
    assert.deepEqual(report.removed, [], testCase.removedMessage);
    assert.deepEqual(report.records.map((r) => r.path), [worktree]);
    assert.match(report.records[0].reason, testCase.reason);
    for (const file of RECORDS) assert.ok(existsSync(join(worktree, file)), `${file} must still be on disk`);
  });
});

testEach("#1373: the same three records PRESENT in the primary with matching sha256 -- removed", [
  { name: "the same three records PRESENT in the primary with matching sha256", files: RECORDS, primary: RECORDS },
  { name: "CONTROL: a merged, clean worktree with NO runs/ records is removed as it always was", files: [], primary: [] },
], (testCase) => {
  const { root, worktree } = buildRecordsFixture(testCase.files);
  withRemoved([root], () => {
    for (const file of testCase.primary) plantRecord(root, file);
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.deepEqual(report.records, []);
    assert.deepEqual(report.removed.map((r) => r.path), [worktree]);
    assert.equal(existsSync(worktree), false);
  });
});

test("#1373: a non-empty runs/ that lists ZERO files is an EMPTY reading too -- refused, never 'nothing to lose'", () => {
  const { root, worktree } = buildRecordsFixture(RECORDS);
  withRemoved([root], () => {
    const result = unverifiedRecords(worktree, root, { list: () => [] });
    assert.equal(result.refused, true);
    assert.match((result as StatedRefusal).reason, /is not empty but ZERO files were listed/);
    assert.deepEqual(unverifiedRecords(worktree, null), { refused: true,
      reason: `${worktree} holds 3 runs/ file(s) and no primary checkout could be found to verify them against -- `
        + "refusing to remove it" }, "no primary to compare against is a refusal, not a pass");
  });
});

test("#1373: the report prints the refusal and its reason under its own heading, never under `removed`", () => {
  const { root, worktree } = buildRecordsFixture(RECORDS);
  withRemoved([root], () => {
    const text = formatAppliedReport(pruneWorktrees(root, { now: LONG_AFTER() }));
    assert.match(text, /^removed 0 worktree\(s\):\nrefused 1 worktree\(s\) holding runs\/ records not verified in the primary checkout/);
    assert.ok(text.includes(`  ${worktree}  (agent/records): ${worktree} holds 3 of 3 runs/ file(s)`));
    assert.ok(existsSync(join(worktree, RECORDS[0])));
  });
});

test("#1373: two of three records verified is NOT enough -- the verified count must equal the listed count, naming 1 of 3", () => {
  const { root, worktree } = buildRecordsFixture(RECORDS);
  withRemoved([root], () => {
    for (const file of RECORDS.slice(0, 2)) plantRecord(root, file);
    const report = pruneWorktrees(root, { now: LONG_AFTER() });
    assert.deepEqual(report.removed, []);
    assert.match(report.records[0].reason, /holds 1 of 3 runs\/ file\(s\)[^:]*: runs\/c\.json$/);
    assert.ok(existsSync(join(worktree, "runs/c.json")), "the one unverified record must still be on disk");
  });
});
