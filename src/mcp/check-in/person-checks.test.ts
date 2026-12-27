/** module: HEY-491 -- `check_in`'s After-merge checks that wait on a person */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import { checkInTools } from "./check-in-tool.ts";

const CHECK = { id: "A11-7#1", key: "A11-7", url: null, line: "The owner picks the licence.", runner: "person", listedAt: 500, state: "open", owner: "The owner", followUpText: null, needsYou: "legal or licensing", overdue: false };

test("HEY-491: check_in names record_check in the act line of a person's check", async () => {
  const board = fakeBoard({ "GET /api/queue": { entries: [], max: 1, afterMergeChecks: [CHECK] }, "GET /api/session-asks": { at: 1_000, asks: [] } });
  const [tool] = checkInTools({ board, now: () => 1_000 });
  const { text } = await tool.call({});
  assert.ok(text.includes("[person-check] A11-7") && text.includes("-> record_check(id: \"A11-7#1\", result: \"passed\" or \"failed\""), text);
});

/** The lines on parked checks of a `check_in` over a board that lists `checks`. */
async function parkedLines(checks: readonly unknown[]): Promise<string[]> {
  const board = fakeBoard({ "GET /api/queue": { entries: [], max: 1, afterMergeChecks: checks }, "GET /api/session-asks": { at: 1_000, asks: [] } });
  const { text } = await checkInTools({ board, now: () => 1_000 })[0].call({});
  return text.split("\n").filter((line) => line.startsWith("Parked person checks"));
}

test("HEY-493: check_in counts the parked checks in one line with the next day, and has none when nothing is parked", async () => {
  const parked = (id: string, until: string) => ({ ...CHECK, id, needsYou: null, parked: { until, why: "held" } });
  assert.deepEqual(await parkedLines([CHECK, parked("A11-8#1", "2027-02-01"), parked("A11-9#1", "2027-01-15")]), ["Parked person checks: 2, next back in Needs you on 2027-01-15 (A11-9#1)"]);
  assert.deepEqual(await parkedLines([CHECK]), []);
});
