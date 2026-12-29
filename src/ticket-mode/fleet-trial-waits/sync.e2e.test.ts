/** module: HEY-558 -- the board registers who waits for a fleet box with a stand-in `fleet` script, and tells the holder of an idle trial box */
import assert from "node:assert/strict";
import { test } from "node:test";

import { markBoardStopping, takingStopBack } from "../pool/board-stop.ts";
import { poolWorkSettled, releasingAfter, until } from "../pool-settle/pool-settled-fixture.ts";
import { ASK, boardOf, HOLDER, TEXT } from "./board.test.support.ts";
import { BOXES } from "./client.test.support.ts";

test("HEY-558: one waiter is registered once a minute, and the holder is typed the text unchanged before the fleet hears it was told", async () => {
  const board = await boardOf({ waits: { "NBF-1": 1 }, asks: [ASK] });
  assert.deepEqual(board.calls(), ["trial wait --label NBF-1 --boxes 1 --json", "trial told ta-1a2b3c4d --json"]);
  assert.deepEqual(board.told(HOLDER), [TEXT]);
  board.stub.asks([]);
  await board.pass();
  assert.equal(board.calls().length, 2, "half a minute on, nothing is called");
  await board.pass();
  assert.deepEqual(board.calls().slice(2), ["trial wait --label NBF-1 --boxes 1 --json"]);
});

test("HEY-558: a wait for named boxes names them, and a change of the boxes is sent at once", async () => {
  const board = await boardOf({ waits: { "NBF-1": BOXES } });
  board.advance(1000);
  board.waitFor("NBF-1", 2);
  await board.pass();
  assert.deepEqual(board.calls(), ["trial wait --label NBF-1 --box a11y-worker-9,a11y-worker-10 --json", "trial wait --label NBF-1 --boxes 2 --json"]);
});

test("HEY-558: two waiters both register, and the question both answers list is typed once and told once", async () => {
  const board = await boardOf({ waits: { "NBF-1": 1, "NBF-2": 1 }, asks: [ASK] });
  assert.deepEqual(board.calls().toSorted((a, b) => a.localeCompare(b)), ["trial told ta-1a2b3c4d --json", "trial wait --label NBF-1 --boxes 1 --json", "trial wait --label NBF-2 --boxes 1 --json"]);
  assert.deepEqual(board.told(HOLDER), [TEXT]);
});

test("HEY-558: a wait that ends is stopped once, after a stop that failed is tried again", async () => {
  const board = await boardOf({ waits: { "NBF-1": 1 } });
  board.stub.set("break-stop");
  board.stub.freeBoxes();
  await board.passes(4);
  const stops = () => board.calls().filter((call) => call.includes("--stop"));
  assert.ok(stops().length >= 2, `a failed stop is repeated: ${JSON.stringify(board.calls())}`);
  board.stub.clear("break-stop");
  await board.pass();
  const succeeded = stops().length;
  await board.passes(4);
  assert.equal(stops().length, succeeded, "none after it succeeds");
  assert.equal(stops()[0], "trial wait --label NBF-1 --stop --json");
});

test("HEY-558: a holder with no run on the board, or a parked one, is neither typed to nor reported as told", async () => {
  const gone = await boardOf({ waits: { "NBF-1": 1 }, asks: [{ ...ASK, holder: "NBF-9" }] });
  assert.deepEqual(gone.calls(), ["trial wait --label NBF-1 --boxes 1 --json"]);
  const parked = await boardOf({ waits: { "NBF-1": 1 }, parked: true, asks: [ASK] });
  await parked.passes(4);
  assert.deepEqual(parked.told(HOLDER), []);
  assert.ok(parked.calls().every((call) => call.startsWith("trial wait ")), JSON.stringify(parked.calls()));
});

test("HEY-558: a delivery herdr refuses is not reported as told, and the next minute delivers it", async () => {
  const board = await boardOf({ waits: { "NBF-1": 1 }, asks: [ASK], refused: true });
  assert.deepEqual(board.calls(), ["trial wait --label NBF-1 --boxes 1 --json"]);
  board.acceptPrompts();
  await board.passes(2);
  assert.deepEqual(board.told(HOLDER).slice(-1), [TEXT]);
  assert.deepEqual(board.calls().slice(2), ["trial told ta-1a2b3c4d --json"]);
});

test("HEY-558: when told fails after a delivery, the text is not typed again and told is repeated", async () => {
  const board = await boardOf({ waits: { "NBF-1": 1 }, asks: [ASK], broken: "break-told" });
  board.stub.clear("break-told");
  await board.passes(2);
  assert.deepEqual(board.told(HOLDER), [TEXT]);
  assert.equal(board.calls().filter((call) => call.startsWith("trial told")).length, 2);
});

test("HEY-558: a client that does not know trial is not called again for 10 minutes, and the box wait still wakes its run", async () => {
  const board = await boardOf({ waits: { "NBF-1": 1 }, broken: "older" });
  await board.passes(18);
  assert.equal(board.calls().length, 1);
  board.stub.freeBoxes();
  await board.passes(1);
  assert.equal(board.calls().length, 1);
  await board.passes(3);
  assert.equal(board.prompts("NBF-1").filter((text) => text.startsWith("What you waited on has finished")).length, 1);
});

test("HEY-558: a client that does not know trial is tried again after 10 minutes", async () => {
  const board = await boardOf({ waits: { "NBF-1": 1 }, broken: "older" });
  await board.passes(19);
  assert.equal(board.calls().length, 1);
  await board.passes(1);
  assert.equal(board.calls().length, 2);
});

test("HEY-558: a client that hangs holds up no pass, and the next pass starts no second sync", async () => {
  const board = await boardOf({ waits: { "NBF-1": 1 }, broken: "hang", settle: false });
  await releasingAfter(() => board.stub.clear("hang"), async () => {
    await until(() => board.calls().length === 1, "the call that hangs");
    board.advance(120_000);
    await board.tick();
    assert.equal(board.calls().length, 1);
  });
  await poolWorkSettled();
});

test("HEY-558: a board told to stop while the client answers types no question into a pane", async () => {
  const board = await boardOf({ waits: { "NBF-1": 1 }, asks: [ASK], broken: "hang", settle: false });
  await takingStopBack(async () => {
    await releasingAfter(() => board.stub.clear("hang"), async () => {
      await until(() => board.calls().length === 1, "the call that hangs");
      markBoardStopping();
    });
    await poolWorkSettled();
  });
  assert.deepEqual(board.told(HOLDER), []);
  assert.equal(board.calls().length, 1);
});
