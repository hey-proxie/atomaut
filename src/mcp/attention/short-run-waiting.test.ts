// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure functions over a queue read; nothing is run and no network is reached
/** HEY-284: needs_attention lists a short run that has waited over 20 minutes */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ShortRunTurn } from "../../ticket-mode/short-run-turn/turn.types.ts";
import { healthOf, MINUTE, NOW, queueOf } from "../board/board-cases.test.support.ts";
import { attentionItems } from "../needs-attention.ts";

const run = (id: string, ago: number, over: Partial<ShortRunTurn> = {}): ShortRunTurn =>
  ({ kind: "writer", name: `the writer run ${id}`, id, key: "HEY-279", queuedAt: NOW - ago, by: "mcp", hold: null, due: true, ...over });

const itemsOf = (shortRuns: readonly ShortRunTurn[], freeSlots = 0) =>
  attentionItems({ asks: [], queue: queueOf([], { shortRuns }), health: healthOf({ freeSlots }) }, NOW).filter(({ kind }) => kind === "short-run-waiting");

test("HEY-284: a short run that has waited over 20 minutes is an item, and one at 20 minutes is not", () => {
  assert.deepEqual(itemsOf([run("w1", 21 * MINUTE), run("w2", 20 * MINUTE)]), [{ kind: "short-run-waiting", key: "HEY-279", since: NOW - 21 * MINUTE, lane: "watching",
    reason: "the writer run w1 has waited 21 min: next for a free slot", act: "no board action: board_status gives the reason in full" }]);
});

test("HEY-284: a paused board's item says unpause(), and a run waiting with a slot free says only that it waits", () => {
  assert.deepEqual(itemsOf([run("w1", 30 * MINUTE, { hold: "the board is paused", due: false })]).map(({ reason, act }) => [reason, act]),
    [["the writer run w1 has waited 30 min: the board is paused", "unpause()"]]);
  assert.deepEqual(itemsOf([run("w1", 30 * MINUTE)], 1).map(({ reason }) => reason), ["the writer run w1 has waited 30 min: it waits to start"]);
});
