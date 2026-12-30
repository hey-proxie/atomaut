/** HEY-598: a row that is too long to judge is hidden, and rows are judged in turns. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { lineWith, MADE_UP_SECRETS } from "../secrets.test.support.ts";
import { cleanRows, judged } from "./hidden.ts";
import { JUDGED_CHARS } from "./limits.ts";

/** A row with no secret whose one text holds `chars` characters. */
const rowOf = (chars: number): { text: string } => ({ text: "a ".repeat(chars).slice(0, chars) });
const rowsOf = (count: number, chars: number) => Array.from({ length: count }, () => rowOf(chars));

/** How many turns `judged` takes to read `rows`. */
async function turnsFor(rows: readonly { text: string }[]): Promise<number> {
  let turns = 0;
  await judged(rows, () => {
    turns += 1;
    return Promise.resolve();
  });
  return turns;
}

test("HEY-598: a row of the limit is judged and kept, and a longer one is hidden unread and counted", async () => {
  assert.equal(JUDGED_CHARS, 65_536);
  const kept = rowOf(JUDGED_CHARS);
  const answer = await judged([kept, rowOf(JUDGED_CHARS + 1)]);
  assert.deepEqual([answer.rows.length, answer.hidden, answer.shortened], [1, 1, 1]);
  assert.deepEqual(await cleanRows([kept, rowOf(JUDGED_CHARS + 1)]), [kept]);
});

test("HEY-598: a row is over the limit by the sum of its fields", async () => {
  const half = "a ".repeat(JUDGED_CHARS / 4);
  assert.equal((await cleanRows([{ unit: half, text: half }])).length, 1);
  assert.deepEqual(await cleanRows([{ unit: half, text: `${half}a`, total: 1 }]), []);
});

test("HEY-598: rows are judged in slices of at most the limit, a turn before each", async () => {
  assert.equal(await turnsFor(rowsOf(10, 30_000)), 5);
  assert.equal(await turnsFor(rowsOf(2, JUDGED_CHARS / 2)), 1);
  assert.equal(await turnsFor(rowsOf(3, JUDGED_CHARS / 2)), 2);
  assert.equal(await turnsFor([]), 0);
});

test("HEY-598: the first turn comes before the first row is judged", async () => {
  const row = { text: "ordinary" };
  const answer = await judged([row], () => {
    row.text = lineWith("github-token", MADE_UP_SECRETS["github-token"] ?? "");
    return Promise.resolve();
  });
  assert.equal(answer.hidden, 1);
});

test("HEY-598: unless told otherwise, a turn lets the thread run what waits for it", async () => {
  let ran = 0;
  let isDone = false;
  const tick = () => {
    ran += 1;
    if (!isDone) setImmediate(tick);
  };
  setImmediate(tick);
  await judged(rowsOf(10, 30_000));
  isDone = true;
  assert.ok(ran >= 5, `${ran} turns of the event loop ran while the rows were judged`);
});
