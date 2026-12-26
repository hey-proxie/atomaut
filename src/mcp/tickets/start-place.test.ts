// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the board is a fake in memory; nothing is run and no network is reached
/** module: `board_status` says which queued run is next for a free slot, and why (HEY-276) */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { StartPlace, ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import { healthOf, MINUTE, NOW, queueOf } from "../board/board-cases.test.support.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import { readTools } from "../read-tools.ts";

const queued = (key: string, startPlace?: StartPlace): ViewEntry => ({
  ticket: { key, url: `https://linear.app/x/${key}`, branch: key.toLowerCase() }, phase: "queued", queuedAt: NOW - 30 * MINUTE, ...(startPlace === undefined ? {} : { startPlace }),
});

/** What `board_status` says of the queued run `key` on a board that serves `entries` and `health`. */
async function lineOf(key: string, entries: readonly ViewEntry[], health = healthOf({ freeSlots: 0 })): Promise<string | undefined> {
  const board = fakeBoard({ "GET /api/queue": queueOf(entries), "GET /api/config": { version: "v0.428.0", max: 2 }, "GET /api/health": health });
  const status = readTools({ board, now: () => NOW }).find(({ name }) => name === "board_status");
  const {text} = await status!.call({});
  return text.split("\n").find((line) => line.startsWith(`  ${key}: `))?.slice(`  ${key}: `.length);
}

test("HEY-276: board_status says why a queued run is next", async () => {
  const entries = [queued("HEY-1", { place: 1, reason: "urgent, queued 14:42Z" }), queued("HEY-2", { place: 2, reason: "high, a feedback round" }), queued("HEY-3", { place: 3, reason: "medium, up from low after 24 h" }),
    queued("HEY-11", { place: 11, reason: "low, queued 14:42Z" }), queued("HEY-21", { place: 21, reason: "low, queued 14:42Z" })];
  assert.equal(await lineOf("HEY-1", entries), "next for a free slot: urgent, queued 14:42Z");
  assert.equal(await lineOf("HEY-2", entries), "2nd for a free slot: high, a feedback round");
  assert.equal(await lineOf("HEY-3", entries), "3rd for a free slot: medium, up from low after 24 h");
  assert.equal(await lineOf("HEY-11", entries), "11th for a free slot: low, queued 14:42Z");
  assert.equal(await lineOf("HEY-21", entries), "21st for a free slot: low, queued 14:42Z");
});

test("HEY-276: a run that keeps its planner's slot says so, and not that the last pass held it", async () => {
  const health = healthOf({ freeSlots: 1 }, { held: [{ key: "HEY-1", reason: "plan unread: not read yet" }] });
  assert.equal(await lineOf("HEY-1", [queued("HEY-1", { place: 1, reason: "urgent, queued 14:42Z", keepsSlot: true })], health), "its planner's slot is kept for step 1 while its plan and blockers are read");
});

test("HEY-276: a held board keeps today's words for every run", async () => {
  assert.equal(await lineOf("HEY-1", [queued("HEY-1", { place: 1, reason: "urgent, queued 14:42Z" })], healthOf({ freeSlots: 1, holding: "1 queued, and the host's load is past its 4 cores" })), "held by the board (see Holding)");
});

test("HEY-276: a board too old to serve a place keeps today's words", async () => {
  assert.equal(await lineOf("HEY-1", [queued("HEY-1")]), "waits for a free slot");
});
