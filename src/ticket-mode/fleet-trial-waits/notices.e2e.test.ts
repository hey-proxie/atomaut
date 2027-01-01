/** module: HEY-673 -- the board delivers the fleet's notices about idle trial boxes, whether or not a run waits for boxes */
import assert from "node:assert/strict";
import { test } from "node:test";

import { poolWorkSettled, releasingAfter, until } from "../pool-settle/pool-settled-fixture.ts";
import { ASK, boardOf, HOLDER, NOTICE, NOTICE_TEXT, TEXT } from "./board.test.support.ts";

const TOLD = "trial told tn-5e6f7a8b --json";

test("HEY-673: with no run waiting for boxes the holder is typed the notice unchanged, the fleet then hears it was told, and the notices are asked for once a minute", async () => {
  const board = await boardOf({ realNotices: true, waits: {} });
  board.stub.notices([NOTICE]);
  await board.passes(2);
  assert.deepEqual(board.prompts(HOLDER).filter((text) => text === NOTICE_TEXT), [NOTICE_TEXT]);
  assert.deepEqual(board.calls(), [TOLD]);
  assert.deepEqual(board.stub.noticesCalls(), ["trial notices --json", "trial notices --json"]);
  board.stub.notices([]);
  await board.pass();
  assert.equal(board.stub.noticesCalls().length, 2, "half a minute on, nothing is called");
  await board.pass();
  assert.equal(board.stub.noticesCalls().length, 3);
});

test("HEY-673: a notice in the answers of both trial wait and trial notices is typed once and told once", async () => {
  const board = await boardOf({ realNotices: true, waits: { "NBF-1": 1 } });
  board.stub.asks([NOTICE]);
  board.stub.notices([NOTICE]);
  await board.passes(2);
  assert.deepEqual(board.prompts(HOLDER).filter((text) => text === NOTICE_TEXT), [NOTICE_TEXT]);
  assert.deepEqual(board.calls().filter((call) => call.startsWith("trial told")), [TOLD]);
  assert.equal(board.stub.noticesCalls().length, 2);
});

test("HEY-673: a notices call that hangs holds back no question a trial wait answers", async () => {
  const board = await boardOf({ realNotices: true, waits: { "NBF-1": 1 } });
  board.stub.asks([ASK]);
  board.stub.set("hang-notices");
  board.advance(60_000);
  await releasingAfter(() => board.stub.clear("hang-notices"), async () => {
    await board.tick();
    await until(() => board.calls().includes("trial told ta-1a2b3c4d --json"), "the question told while the notices call hangs");
  });
  await poolWorkSettled();
  assert.deepEqual(board.told(HOLDER), [TEXT]);
});

test("HEY-673: a holder with no run on the board, or a parked one, is neither typed the notice nor reported as told", async () => {
  const gone = await boardOf({ realNotices: true, waits: {} });
  gone.stub.notices([{ ...NOTICE, holder: "NBF-9" }]);
  await gone.passes(4);
  assert.deepEqual(gone.calls(), []);
  const parked = await boardOf({ realNotices: true, waits: {}, parked: true });
  parked.stub.notices([NOTICE]);
  await parked.passes(4);
  assert.deepEqual(parked.prompts(HOLDER).filter((text) => text === NOTICE_TEXT), []);
  assert.deepEqual(parked.calls(), []);
});

test("HEY-673: a notice herdr refuses is not reported as told, and is delivered once the pane takes it", async () => {
  const board = await boardOf({ realNotices: true, waits: {}, refused: true });
  board.stub.notices([NOTICE]);
  await board.passes(2);
  assert.deepEqual(board.calls(), []);
  board.acceptPrompts();
  await board.passes(2);
  assert.deepEqual(board.prompts(HOLDER).slice(-1), [NOTICE_TEXT]);
  assert.deepEqual(board.calls(), [TOLD]);
});

test("HEY-673: when told fails after a notice was delivered, it is not typed again and told is repeated", async () => {
  const board = await boardOf({ realNotices: true, waits: {} });
  board.stub.set("break-told");
  board.stub.notices([NOTICE]);
  await board.passes(2);
  board.stub.clear("break-told");
  await board.passes(2);
  assert.deepEqual(board.prompts(HOLDER).filter((text) => text === NOTICE_TEXT), [NOTICE_TEXT]);
  assert.deepEqual(board.calls(), [TOLD, TOLD]);
});

