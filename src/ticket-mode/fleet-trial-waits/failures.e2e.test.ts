/** module: HEY-558 -- what the board does, and says, when a trial command does not go through or its answer cannot be trusted */
import assert from "node:assert/strict";
import { test } from "node:test";

import { sayingOnStderr } from "../server/board-fixture.ts";
import { ASK, boardOf, HOLDER, TEXT } from "./board.test.support.ts";

const stopsOf = (calls: readonly string[]): number => calls.filter((call) => call.includes("--stop")).length;
const trialLines = (written: readonly string[]): string[] => written.filter((line) => line.includes("fleet trial waits"));

test("HEY-558: a failing stop is tried until 5 minutes after the last refresh that succeeded, however long the wait stood", async () => {
  const board = await boardOf({ waits: { "NBF-1": 1 } });
  await board.passes(14);
  board.stub.set("break-stop");
  board.stub.freeBoxes();
  await board.passes(4);
  assert.ok(stopsOf(board.calls()) >= 2, `still tried after 7 minutes of refreshes: ${JSON.stringify(board.calls())}`);
  await board.passes(10);
  const tried = stopsOf(board.calls());
  await board.passes(4);
  assert.equal(stopsOf(board.calls()), tried, "the wait has lapsed, so there is nothing left to end");
});

test("HEY-558: a fleet that cannot be read is said once, and again after it could be read", async () => {
  const written: string[] = [];
  await sayingOnStderr(written, async () => {
    const board = await boardOf({ waits: { "NBF-1": 1 } });
    board.stub.unread("no ledger");
    await board.passes(4);
    assert.equal(trialLines(written).length, 1);
    board.stub.asks([]);
    await board.passes(2);
    board.stub.unread("no ledger");
    await board.passes(2);
  });
  assert.deepEqual(trialLines(written), Array.from({ length: 2 }, () => "ticket:serve: fleet trial waits: NBF-1 waits, but the fleet could not be read: no ledger\n"));
});

test("HEY-558: a host with no fleet client says so once, and names no ticket", async () => {
  const written: string[] = [];
  await sayingOnStderr(written, async () => {
    const board = await boardOf({ waits: { "NBF-1": 1 }, client: "/nonexistent/fleet" });
    await board.passes(42);
  });
  assert.deepEqual(trialLines(written), ["ticket:serve: fleet trial waits: /nonexistent/fleet is not on this host, so no holder of an idle trial box is asked\n"]);
});

test("HEY-558: an older client is said once, although it is tried again", async () => {
  const written: string[] = [];
  await sayingOnStderr(written, async () => {
    const board = await boardOf({ waits: { "NBF-1": 1 }, broken: "older" });
    await board.passes(21);
    assert.equal(board.calls().length, 2);
  });
  assert.equal(trialLines(written).length, 1);
});

test("HEY-558: a question listed again after its told succeeded is typed again", async () => {
  const board = await boardOf({ waits: { "NBF-1": 1 }, asks: [ASK] });
  await board.passes(2);
  assert.deepEqual(board.told(HOLDER), [TEXT, TEXT]);
});
