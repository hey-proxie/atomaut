import assert from "node:assert/strict";
import { test } from "node:test";
import { advanceDeadlocks, deadlockKey, deadlockLine, deadlocksOf } from "./b4-cycle.ts";
import type { Sighting } from "./b4-cycle.types.ts";

const EDGES: Record<number, number[]> = { 4575: [4514, 4580], 4514: [4516], 4580: [4278] };
const blockersOf = (row: number) => EDGES[row] ?? [];
const loop = (row: number) => ({ 1: [2], 2: [3], 3: [1] })[row as 1 | 2 | 3] ?? [];
const SHELVING = { shelved: 4516, pr: "control#32", closes: [4575] };

test("the chain: a pull request closing #4575 shelves #4516, which #4575 waits on through #4514", () => {
  const found = deadlocksOf([SHELVING], blockersOf);
  assert.deepEqual(found, [{ shelved: 4516, pr: "control#32", path: [4575, 4514, 4516] }]);
  assert.equal(deadlockLine(found[0]), "blocking-impact: DEADLOCK #4516 is shelved by control#32, which closes #4575, which waits on #4514, which waits on #4516: no tick will clear it");
});

test("the twin: a pull request closing a row that does not wait on the shelved one prints nothing", () => {
  assert.deepEqual(deadlocksOf([{ ...SHELVING, closes: [4580] }], blockersOf), []);
  assert.deepEqual(deadlocksOf([{ ...SHELVING, closes: [] }], blockersOf), []);
});

test("a pull request closing the shelved row is that row's own work and is not named", () => {
  assert.deepEqual(deadlocksOf([{ ...SHELVING, closes: [4516, 4575] }], blockersOf), []);
});

test("the first hop is enough: a closed row that waits directly on the shelved one", () => {
  assert.deepEqual(deadlocksOf([{ ...SHELVING, closes: [4514] }], blockersOf), [{ shelved: 4516, pr: "control#32", path: [4514, 4516] }]);
});

test("the walk ends on a cycle among the rows, and names nothing when it never reaches the shelved row", () => {
  assert.deepEqual(deadlocksOf([{ shelved: 9, pr: "#7", closes: [1] }], loop), []);
  assert.deepEqual(deadlocksOf([{ shelved: 3, pr: "#7", closes: [1] }], loop), [{ shelved: 3, pr: "#7", path: [1, 2, 3] }]);
});

test("one deadlock per shelved row, through the lowest closed row that leads back", () => {
  const found = deadlocksOf([{ ...SHELVING, closes: [4575, 4514] }], blockersOf);
  assert.deepEqual(found.map((d) => d.path), [[4514, 4516]]);
});

test("a cycle read again after its escalation is kept as it is: no second escalation, and it is not broken", () => {
  const sighting: Sighting = { shelved: 4516, pr: "control#32", path: [4575, 4514, 4516], holder: "worker-1" };
  const key = deadlockKey(sighting);
  const first = advanceDeadlocks({}, [sighting], 1_000);
  assert.deepEqual(first.moves, [{ kind: "wake-holder", deadlock: sighting, holder: "worker-1", since: 1_000 }]);
  assert.equal(first.episodes[key].escalated, false);
  const second = advanceDeadlocks(first.episodes, [sighting], 2_000);
  assert.deepEqual(second.moves, [{ kind: "escalate", deadlock: sighting, woke: "worker-1", since: 1_000 }]);
  assert.equal(second.episodes[key].escalated, true);
  const third = advanceDeadlocks(second.episodes, [sighting], 3_000);
  assert.deepEqual(third.moves, []);
  assert.deepEqual(third.episodes, second.episodes);
  assert.deepEqual(third.broken, []);
});
