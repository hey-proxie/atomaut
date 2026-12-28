/** HEY-66: what the board reads of the child that loads the reviewer's gate, and how it starts it. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { GATE_LOOK_MS, gateLookOf, lookAtGate } from "./gate-look.ts";

const exited = (stdout: string, status: number | null = 0, stderr = "") => ({ status, stdout, stderr });

test("HEY-66: the last line of a child that exited cleanly is its answer: a refusal, or none", () => {
  assert.deepEqual(gateLookOf(exited('noise\n{"refusal":null}\n')), { refusal: null });
  assert.deepEqual(gateLookOf(exited('{"refusal":"no primary"}\n')), { refusal: "no primary" });
});

test("HEY-66: a child that failed, timed out or printed no answer is a failure, never a gate that loads", () => {
  assert.deepEqual(gateLookOf(exited('{"refusal":null}\n', 1, "boom\n")), { failure: "boom" });
  assert.deepEqual(gateLookOf({ ...exited("", null), spawnError: "ETIMEDOUT" }), { failure: "ETIMEDOUT" });
  for (const stdout of ["", "{}\n", "null\n", '{"refusal":1}\n']) assert.deepEqual(gateLookOf(exited(stdout)), { failure: "the child exited 0 and printed no answer" }, stdout);
});

test("HEY-66: the child is this Node, bounded at a minute", async () => {
  const asked: unknown[] = [];
  const answer = await lookAtGate(async (file, commandArguments, options) => { asked.push(file, commandArguments[0], options); return exited('{"refusal":null}\n'); });
  assert.deepEqual(answer, { refusal: null });
  assert.deepEqual(asked, [process.execPath, "--input-type=module", { timeoutMs: 60_000 }]);
  assert.equal(GATE_LOOK_MS, 60_000);
});
