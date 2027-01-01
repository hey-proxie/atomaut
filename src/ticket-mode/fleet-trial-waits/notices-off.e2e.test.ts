/** module: HEY-673 -- what the board does, and says, when the fleet's notices call does not go through */
import assert from "node:assert/strict";
import { test } from "node:test";

import { sayingOnStderr } from "../server/board-fixture.ts";
import { ASK, boardOf, HOLDER, NOTICE, TEXT } from "./board.test.support.ts";

const trialLines = (written: readonly string[]): string[] => written.filter((line) => line.includes("fleet trial waits"));
const said = (line: string): string => `ticket:serve: fleet trial waits: ${line}\n`;

test("HEY-673: a client that knows trial but not trial notices leaves the box waits as they were, and is asked for notices again after 10 minutes", async () => {
  const written: string[] = [];
  await sayingOnStderr(written, async () => {
    const board = await boardOf({ realNotices: true, waits: { "NBF-1": 1 }, asks: [ASK], withoutNotices: true });
    assert.deepEqual(board.told(HOLDER), [TEXT]);
    assert.equal(trialLines(written).length, 1, "said at the first call");
    board.stub.asks([]);
    await board.passes(19);
    assert.equal(board.stub.noticesCalls().length, 1);
    await board.passes(1);
    assert.equal(board.stub.noticesCalls().length, 2);
    assert.equal(board.calls().filter((call) => call.startsWith("trial wait --label NBF-1 --boxes")).length, 11, "registered, then refreshed each minute");
    board.stub.freeBoxes();
    await board.passes(4);
    assert.ok(board.calls().includes("trial wait --label NBF-1 --stop --json"), JSON.stringify(board.calls()));
  });
  assert.equal(trialLines(written).length, 1);
  assert.match(trialLines(written)[0] ?? "", /does not know `trial notices`, so no holder of an idle trial box is told of a queued job/);
});

test("HEY-673: a client that does not know trial is said once, with no run waiting", async () => {
  const written: string[] = [];
  await sayingOnStderr(written, async () => {
    const board = await boardOf({ realNotices: true, waits: {} });
    board.stub.set("older");
    await board.passes(40);
    assert.equal(board.stub.noticesCalls().length, 3, "at the start, a minute on, and 10 minutes after that");
  });
  assert.equal(trialLines(written).length, 1);
  assert.match(trialLines(written)[0] ?? "", /does not know `trial`, so no holder of an idle trial box is asked/);
});

test("HEY-673: a host with no fleet client and no run waiting logs nothing", async () => {
  const written: string[] = [];
  await sayingOnStderr(written, async () => {
    const board = await boardOf({ realNotices: true, waits: {}, client: "/nonexistent/fleet" });
    await board.passes(42);
  });
  assert.deepEqual(trialLines(written), []);
});

test("HEY-673: a notices call that fails, an unread fleet and a malformed notice are each said once until the call goes well", async () => {
  const written: string[] = [];
  await sayingOnStderr(written, async () => {
    const board = await boardOf({ realNotices: true, waits: {} });
    board.stub.set("break-notices");
    await board.passes(4);
    board.stub.clear("break-notices");
    await board.passes(2);
    board.stub.notices([], "no ledger");
    await board.passes(4);
    board.stub.notices([]);
    await board.passes(2);
    board.stub.notices([{ ...NOTICE, id: "-x" }]);
    await board.passes(4);
  });
  assert.deepEqual(trialLines(written), [
    said("fleet trial notices failed: control plane unreachable"),
    said("the fleet could not be read for the notices: no ledger"),
    said("left out 1 malformed notices"),
  ]);
});
