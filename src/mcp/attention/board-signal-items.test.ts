import assert from "node:assert/strict";
import { test } from "node:test";

import type { BoardSignal } from "../../ticket-mode/board-signals/store.types.ts";
import { attentionItems } from "../needs-attention.ts";
import { boardSignalItems } from "./board-signal-items.ts";

const FULL: BoardSignal = { kind: "tracker-full", key: null, reason: "the tracker holds 248 of its 250 issues", since: 5, act: "archive closed issues" };

test("A11-533: each board signal is one item in the source's own words, and unread signals make none", () => {
  assert.deepEqual(boardSignalItems([FULL]), [FULL]);
  assert.deepEqual(boardSignalItems(null), []);
});

test("A11-533: with board-signals.json holding one tracker-full signal, needs_attention lists one tracker-full item with its reason and act", () => {
  const items = attentionItems({ asks: [], queue: { entries: [], max: 10 }, health: null, signals: [FULL] }, 10);
  assert.deepEqual(items, [{ kind: "tracker-full", lane: "health", key: null, reason: FULL.reason, since: 5, act: FULL.act }]);
});

test("A11-552: a signal's target is carried to its item, and an item of a signal with none has no target field", () => {
  const stalled: BoardSignal = { kind: "stalled", key: "A11-1", target: "https://github.com/a11ign/a11ign/pull/5755", reason: "r", since: 1, act: "a" };
  assert.deepEqual(boardSignalItems([stalled, FULL]), [stalled, FULL]);
  assert.equal("target" in boardSignalItems([FULL])[0], false);
});

test("HEY-635: a signal that says its lane is listed there, although its kind is only watched", () => {
  const redPull: BoardSignal = { kind: "ticketless-pull", key: null, reason: "r", since: 1, act: "a", target: "https://github.com/a11ign/a11ign/pull/1", lane: "needs-you" };
  const quiet: BoardSignal = { ...redPull, lane: undefined, target: "https://github.com/a11ign/a11ign/pull/2" };
  const items = attentionItems({ asks: [], queue: { entries: [], max: 10 }, health: null, signals: [quiet, redPull] }, 10);
  assert.deepEqual(items.map(({ lane, target }) => [lane, target]), [["needs-you", redPull.target], ["watching", quiet.target]]);
});

test("HEY-327: the act of an item the board would file says how to dismiss it, by its whole id, and the signal is unchanged", () => {
  const url = "https://github.com/hey-proxie/atomaut/pull/2603 decisions 2026-12-22T23:40:04.383Z";
  const dropped: BoardSignal = { kind: "round-not-done", key: "HEY-299", target: url, reason: "r", since: 1, act: "a" };
  assert.equal(boardSignalItems([dropped])[0].act, `a; filing_dismiss(id: "round-not-done:${url}", reason: "…", confirm: true) drops it`);
  assert.equal(dropped.act, "a");
});
