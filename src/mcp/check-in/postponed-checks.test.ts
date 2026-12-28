/** module: HEY-469 -- `check_in`'s postponed After-merge checks */
import assert from "node:assert/strict";
import { test } from "node:test";

import { fakeBoard } from "../board/fake-board.test.support.ts";
import { checkInTools } from "./check-in-tool.ts";

const DUE = Date.parse("2026-12-27T07:00:00Z");
const PULL = "https://github.com/a11ign/screenreader-worker/pull/232";
const CHECKS = [
  { id: "A11-1012#1", dueAt: DUE, times: 1, why: "not merged", waitsFor: { pullRequest: PULL, until: "merged" } },
  { id: "A11-1012#2", dueAt: DUE, times: 2, why: "no release", waitsFor: { pullRequest: PULL, until: "released" } },
  { id: "A11-9#1", dueAt: DUE, times: 1, why: "3 of 7 days" },
];

/** `check_in` with `arguments_` on a board whose queue holds `more`. */
async function checkIn(more: Record<string, unknown>, arguments_: Record<string, unknown> = {}): Promise<string> {
  const queue = { entries: [], max: 1, ...more };
  const [tool] = checkInTools({ board: fakeBoard({ "GET /api/queue": queue }), now: () => DUE });
  const answer = await tool.call(arguments_);
  return answer.text;
}

test("HEY-469: check_in shows each postponed check with what it waits for", async () => {
  const text = await checkIn({ afterMergePostponed: CHECKS });
  assert.ok(text.endsWith([
    "Postponed After-merge checks:",
    "A11-1012#1 postponed: waits for a11ign/screenreader-worker#232 to merge, read again by 2026-12-27T07:00Z at the latest (read again 1 of 3): not merged",
    "A11-1012#2 postponed: waits for a release of a11ign/screenreader-worker that holds #232, read again by 2026-12-27T07:00Z at the latest (read again 2 of 3): no release",
    "A11-9#1 postponed: waits until 2026-12-27T07:00Z (read again 1 of 3): 3 of 7 days",
  ].join("\n")), text);
});

test("HEY-469: check_in with detail carries the postponed checks", async () => {
  const text = await checkIn({ afterMergePostponed: CHECKS }, { detail: true });
  assert.deepEqual(JSON.parse(text).postponedChecks, CHECKS);
});

test("HEY-469: check_in shows no section when none is postponed or the board sends no list", async () => {
  for (const more of [{}, { afterMergePostponed: [] }]) assert.doesNotMatch(await checkIn(more), /Postponed After-merge/);
  const text = await checkIn({}, { detail: true });
  assert.deepEqual(JSON.parse(text).postponedChecks, []);
});

test("HEY-469: check_in cuts a long reason", async () => {
  const text = await checkIn({ afterMergePostponed: [{ id: "A11-9#1", dueAt: DUE, times: 1, why: "y".repeat(400) }] });
  const line = text.split("\n").at(-1) ?? "";
  assert.ok(line.startsWith("A11-9#1 postponed:") && line.length < 260, line);
});

test("HEY-469: a detail answer too long to send drops postponed checks and says how to read them", async () => {
  const many = Array.from({ length: 1200 }, (_, n) => ({ id: `A11-${n}#1`, dueAt: DUE, times: 1, why: "y".repeat(100) }));
  const { omitted, postponedChecks } = JSON.parse(await checkIn({ afterMergePostponed: many }, { detail: true }));
  assert.ok(postponedChecks.length < many.length);
  assert.equal(omitted.postponedChecks.get, "check_in without detail");
});
