/**
 * a11ign/agent-org#3640: what is checked from the door's TEXT, with no program started. The door is run, and mutated, in `door-refuses-stale-head.e2e.test.ts` and `door-stale-head-mutants-*.e2e.test.ts`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { DOOR, EXIT_HEAD_MOVED, EXIT_MALFORMED, EXIT_SECOND_REVIEW, EXIT_UNDETERMINED } from "../door-stale-head/stale-head-cases-fixture.ts";
import { READING_MUTANTS, STALE_HEAD_MUTANTS, UNREADABLE_MUTANTS } from "../door-stale-head/stale-head-cases-fixture/mutants-fixture.ts";

test("the new code is its own: not 0, and none of the codes the door already had", () => {
  for (const other of [0, EXIT_MALFORMED, EXIT_SECOND_REVIEW, EXIT_UNDETERMINED]) assert.notEqual(EXIT_HEAD_MOVED, other);
  assert.match(readFileSync(DOOR, "utf8"), new RegExp(String.raw`EXIT_HEAD_MOVED=${EXIT_HEAD_MOVED}\b`), "and the door says 5 by the same name");
  assert.match(readFileSync(DOOR, "utf8"), /^#\s+5\s+REFUSED: the head moved since you reviewed it/m, "and documents it in its header");
});

test("every mutant's marker is in the door exactly once, so none mutates nothing", () => {
  const source = readFileSync(DOOR, "utf8");
  for (const { name, from } of [...STALE_HEAD_MUTANTS, ...READING_MUTANTS, ...UNREADABLE_MUTANTS]) assert.equal(source.split(from).length - 1, 1, `${name}: marker not found exactly once`);
});
