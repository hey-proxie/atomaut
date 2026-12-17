import assert from "node:assert/strict";
import { test } from "node:test";
import { LIAISON_EVERY_MS, LIAISON_IDLE_BEFORE_COMPACT_MS, LIAISON_SEAT } from "./seat.ts";
import { boardSeat, logged, SESSION, useLastTurn, writesOf } from "./seat.test.support.ts";

/** The writes of a seat started, then in `status` (idle by default) for `idleMs` over sweeps a minute apart, with its last turn `turn`. */
async function writesWhenIdle(turn: { cacheRead: number; model: string } | null, { idleMs = LIAISON_IDLE_BEFORE_COMPACT_MS, status = "idle" } = {}): Promise<{ writes: string[]; prompts: string[][]; said: string[] }> {
  useLastTurn(turn);
  const board = boardSeat();
  await board.sweep();
  board.status.set(LIAISON_SEAT, status);
  const before = board.calls().length;
  const said: string[] = [];
  for (let waited = 0; waited <= idleMs; waited += LIAISON_EVERY_MS) {
    board.advance(LIAISON_EVERY_MS);
    said.push(...(await logged(board.sweep)));
  }
  useLastTurn(null);
  const after = board.calls().slice(before);
  return { writes: writesOf(after), prompts: after.filter((args) => args[2] === "agent" && args[3] === "prompt"), said };
}

test("a liaison idle for two sweeps and over half its Sonnet window is compacted then, once, and said; the next order does not wait for it", async () => {
  const { writes, prompts, said } = await writesWhenIdle({ cacheRead: 600_000, model: "claude-sonnet-5-5" });
  assert.deepEqual(writes, ["agent prompt"]);
  assert.deepEqual(prompts[0].slice(0, 2), ["--session", SESSION]);
  assert.equal(prompts[0].at(-1), "/compact");
  assert.deepEqual(said, [`liaison: compacted while idle, at 600000 tokens (session ${SESSION})`]);
});

test("a liaison is not compacted while working, before two idle sweeps, or under the threshold for its model", async () => {
  assert.deepEqual((await writesWhenIdle({ cacheRead: 600_000, model: "claude-sonnet-5-5" }, { status: "working" })).writes, [], "working");
  assert.deepEqual((await writesWhenIdle({ cacheRead: 600_000, model: "claude-sonnet-5-5" }, { idleMs: LIAISON_IDLE_BEFORE_COMPACT_MS - 2 * LIAISON_EVERY_MS })).writes, [], "idle for one sweep");
  assert.deepEqual((await writesWhenIdle({ cacheRead: 130_000, model: "claude-sonnet-5-5" })).writes, [], "a Sonnet seat at 130k is under half its window");
  assert.deepEqual((await writesWhenIdle(null)).writes, [], "no transcript to read");
  assert.deepEqual((await writesWhenIdle({ cacheRead: 130_000, model: "claude-opus-5" })).writes, ["agent prompt"], "another model keeps the 120k threshold");
});
