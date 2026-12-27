/** HEY-473: that a process had to be killed is written to the state of its own start only */
import assert from "node:assert/strict";
import { test } from "node:test";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { stateWith, START } from "./process.test.support.ts";
import { noteKilled, readState, writeState } from "./record.ts";

test("HEY-473: the detail is kept on a stopped state of the same start, with its status as the stop made it", () => {
  const directory = temporaryDirectory("ticket-process-record-");
  writeState(directory, stateWith({ status: "stopped" }));
  noteKilled(directory, START, "killed: it would not end");
  assert.deepEqual(readState(directory), stateWith({ status: "stopped", detail: "killed: it would not end" }));
});

test("HEY-473: the detail is not written over a later start, nor where there is no state", () => {
  const directory = temporaryDirectory("ticket-process-record-");
  noteKilled(directory, START, "killed: it would not end");
  assert.equal(readState(directory), null);
  writeState(directory, stateWith({ begun: START + 1 }));
  noteKilled(directory, START, "killed: it would not end");
  assert.deepEqual(readState(directory), stateWith({ begun: START + 1 }));
});
