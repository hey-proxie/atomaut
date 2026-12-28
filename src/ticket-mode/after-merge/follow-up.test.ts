/** A follow-up decided as none, as the checks file of every release writes it and as this one holds it. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { ChecksFile } from "./check-record.types.ts";
import { decideFollowUp } from "./checks.ts";
import { followUpRead, followUpWritten, isFollowUpDecided } from "./follow-up.ts";
import { loadChecks, saveChecks } from "./store.ts";

const failed = (id: string, more: object = {}) => ({ id, state: "failed", ...more });

function written() {
  const path = `${temporaryDirectory("follow-up-")}/after-merge-checks.json`;
  writeFileSync(path, JSON.stringify({ checks: { "K-1#1": failed("K-1#1", { followUp: null }), "K-1#2": failed("K-1#2"), "K-1#3": failed("K-1#3", { followUp: "w-1" }) } }));
  return path;
}

const onDisk = (path: string): unknown => (JSON.parse(readFileSync(path, "utf8")) as ChecksFile).checks;

test("a file that holds followUp null, none or a request loads as decided none, undecided and filed", () => {
  const { checks } = loadChecks(written());
  assert.deepEqual(Object.values(checks).map(isFollowUpDecided), [true, false, true]);
  assert.deepEqual(checks["K-1#1"], failed("K-1#1", { hasNoFollowUp: true }));
});

test("a file saved again holds followUp as the previous release reads it", () => {
  const path = written();
  const before = onDisk(path);
  saveChecks(path, loadChecks(path));
  assert.deepEqual(onDisk(path), before);
});

test("a follow-up decided as none is saved as null, and takes no second decision", () => {
  const path = written();
  const decided = decideFollowUp(loadChecks(path), "K-1#2", null);
  assert.ok(decided.ok);
  saveChecks(path, decided.file);
  assert.deepEqual((onDisk(path) as Record<string, unknown>)["K-1#2"], failed("K-1#2", { followUp: null }));
  assert.equal(decideFollowUp(loadChecks(path), "K-1#2", "w-2").ok, false);
});

test("an answer that writes followUp null is read as decided none", () => {
  const served = followUpWritten({ hasNoFollowUp: true as const });
  assert.deepEqual(served, { followUp: null });
  assert.deepEqual(followUpRead(served), { hasNoFollowUp: true });
});
