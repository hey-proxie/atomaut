// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a pure change over records in memory
/** HEY-42: the board takes A11-282's check on by the release's own data. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ADOPTED_CHECKS, adoptChecks } from "./adopted.ts";
import type { CheckRecord, ChecksFile } from "./checks.ts";

const NOW = Date.parse("2026-12-16T09:00:00Z");
const ID = "A11-282#1";

const parked: CheckRecord = {
  id: ID, key: "A11-282", url: null, line: "Chairman session: the p99 is under 100 ms.", owner: "Chairman session", runner: "agent", listedAt: 1, state: "open",
  needs: { capability: "board-key", why: "health answers only to the key", request: null }, verifier: { run: null, tries: 1 }, waitingFor: "run", handedOff: "why", dueAt: 5,
};

const fileOf = (check: CheckRecord): ChecksFile => ({ checks: { [check.id]: check } });

test("an open parked check is taken by the board, with its line and owner as written", () => {
  const { [ID]: taken } = adoptChecks(fileOf(parked), NOW).checks;
  assert.deepEqual(taken, { id: ID, key: "A11-282", url: null, line: parked.line, owner: "Chairman session", listedAt: 1, state: "open", runner: "board", observe: { spec: ADOPTED_CHECKS[ID].spec, from: NOW } });
});

test("a check a verifier run holds is left to it, and taken once the run is gone", () => {
  const held = fileOf({ ...parked, verifier: { run: "c1", tries: 1 } });
  assert.equal(adoptChecks(held, NOW), held);
  assert.equal(adoptChecks(fileOf({ ...parked, verifier: { run: null, tries: 1 } }), NOW).checks[ID].runner, "board");
});

test("a closed check, a watched one and a file without the id are left as they are", () => {
  const untouched = [fileOf({ ...parked, state: "passed" }), fileOf({ ...parked, observe: { spec: ADOPTED_CHECKS[ID].spec, from: 1 } }), fileOf({ ...parked, id: "HEY-1#1" })];
  for (const file of untouched) assert.equal(adoptChecks(file, NOW), file);
});
