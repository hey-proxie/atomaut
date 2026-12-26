// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a board-signals file in a temporary folder, read in memory; nothing is spawned
/**
 * HEY-171: with `board-signals.json` holding one `unblocked-idle` signal, `needs_attention` lists one item of that kind in the `watching` lane, with its reason and act, after the queue-stalled items and before the missed targets.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { loadSignals, setSignals } from "../../ticket-mode/board-signals/store.ts";
import type { BoardSignal } from "../../ticket-mode/board-signals/store.types.ts";
import { ATTENTION_KINDS, attentionItems } from "../needs-attention.ts";

const IDLE: BoardSignal = {
  kind: "unblocked-idle", key: "A11-669", target: "A11-669", since: Date.parse("2026-12-17T12:24:00Z"),
  reason: "its blockers A11-666, A11-667 are all done and it has sat unqueued since 12:24Z", act: 'queue(keys: ["A11-669"]) starts it; leave it if it was parked on purpose',
};

test("HEY-171: with board-signals.json holding one unblocked-idle signal, needs_attention lists one unblocked-idle item in the watching lane, with its reason and act", () => {
  const stateDirectory = temporaryDirectory("unblocked-idle-");
  setSignals(stateDirectory, "unblocked", [IDLE]);
  const items = attentionItems({ asks: [], queue: { entries: [], max: 10 }, health: null, signals: loadSignals(stateDirectory) }, Date.parse("2026-12-17T13:30:00Z"));
  assert.deepEqual(items, [{ kind: "unblocked-idle", lane: "watching", key: "A11-669", target: "A11-669", reason: IDLE.reason, since: IDLE.since, act: IDLE.act }]);
});

test("HEY-171: unblocked-idle is ranked after queue-stalled and before target-missed, and no signal of the source is no item", () => {
  const kinds = [...ATTENTION_KINDS];
  assert.ok(kinds.indexOf("queue-stalled") < kinds.indexOf("unblocked-idle") && kinds.indexOf("unblocked-idle") < kinds.indexOf("target-missed"));
  const stateDirectory = temporaryDirectory("unblocked-none-");
  setSignals(stateDirectory, "unblocked", []);
  assert.deepEqual(attentionItems({ asks: [], queue: { entries: [], max: 10 }, health: null, signals: loadSignals(stateDirectory) }, 1), []);
});
