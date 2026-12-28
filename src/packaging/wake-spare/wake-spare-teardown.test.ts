/**
 * A spawned engineer's record (#2323): what its cycles say, that its spawn is registered, and that it acts as the workers' account.
 * Every fact is injected, so this file starts no program; the `wake` entry is in `wake-spare-teardown-process.e2e.test.ts`.
 * A line that counts carries `rows`, with exactly one row in it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { engineerRoles } from "../../ticket-mode/seat-prompt/delivered-text.ts";
import { readSpareCycles } from "../../wake/session-endings.ts";

test("#2505: the engineer roster lists no standing address, so every engineer is a spare-family instance", () => {
  assert.deepEqual(engineerRoles(), []);
});

test("#2323: an unreadable ledger line is a FAILED cycle, so a corrupt line cannot bridge a run of clean ones", () => {
  const raw = `${JSON.stringify({ role: "worker-4", row: 1, at: 1, rows: [1], clean: true, why: "x" })}\nnot json\n`
    + `${JSON.stringify({ role: "worker-4", row: 2, at: 2, rows: [2], clean: true, why: "x" })}\n`;
  const read = readSpareCycles("x", (() => raw) as never);
  assert.equal(read.length, 3);
  assert.deepEqual(read.map((line) => line.clean), [true, false, true]);
  assert.deepEqual(readSpareCycles("x", (() => { throw Object.assign(new Error("no"), { code: "ENOENT" }); }) as never), []);
});
