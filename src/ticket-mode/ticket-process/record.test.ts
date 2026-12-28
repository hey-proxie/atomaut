/** HEY-473: that a process had to be killed is written to the state of its own start only */
import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { START, stateWith } from "./process.test.support.ts";
import { readState, writeKill, writeState } from "./record.ts";

test("HEY-473: the detail is kept on a stopped state of the same start, with its status as the stop made it", () => {
  const directory = temporaryDirectory("ticket-process-record-");
  writeState(directory, stateWith({ status: "stopped" }));
  writeKill(directory, START, "killed: it would not end");
  assert.deepEqual(readState(directory), stateWith({ status: "stopped", detail: "killed: it would not end" }));
});

test("HEY-473: the detail is not written over a later start, nor where there is no state", () => {
  const directory = temporaryDirectory("ticket-process-record-");
  writeKill(directory, START, "killed: it would not end");
  assert.equal(readState(directory), null);
  writeState(directory, stateWith({ begun: START + 1 }));
  writeKill(directory, START, "killed: it would not end");
  assert.deepEqual(readState(directory), stateWith({ begun: START + 1 }));
});

test("HEY-473: a stop by the board, which writes no state, still gets the detail of a kill", () => {
  const directory = temporaryDirectory("ticket-process-record-");
  writeState(directory, stateWith({ status: "running" }));
  writeKill(directory, START, "killed: it would not end");
  assert.deepEqual(readState(directory), stateWith({ status: "running", detail: "killed: it would not end" }));
});
