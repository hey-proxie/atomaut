// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a stand-in process, and one `node` child that runs a fixture file written to a temporary directory
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { runCommand } from "./command-exit.ts";
import type { CommandProcess, ExitRecord } from "./command-exit.types.ts";
import assert from "node:assert/strict";

function fakeProcess() {
  const written: string[] = [];
  const events = new EventEmitter();
  const exit: ExitRecord = { code: undefined };
  const proc: CommandProcess = { events, stderr: { write: (text: string) => { written.push(text); } }, setExitCode: (code) => { exit.code = code; } };
  return { proc, events, exit, written };
}

test("a process that exits before the body settles gets one line that names the command", async () => {
  const { proc, events, exit, written } = fakeProcess();
  const running = runCommand("start herdr --move", () => new Promise<number>(() => undefined), proc);
  events.emit("exit", 13);
  assert.equal(written.length, 1);
  assert.match(written[0], /^atomaut start herdr --move: ended before it finished, waiting on something nothing could finish \(Node exit 13\)\. This is a bug in atomaut: what it printed above was done, and nothing after it was\.\n$/);
  assert.equal(exit.code, undefined, "the wrapper does not change the exit code Node chose");
  void running;
});

test("an exit with any other code is not named: it is a decision, not an unsettled await", () => {
  const { proc, events, written } = fakeProcess();
  void runCommand("start ui", () => new Promise<number>(() => undefined), proc);
  events.emit("exit", 2);
  assert.deepEqual(written, []);
});

test("a body that settles sets the exit code, says nothing, and leaves no listener on the process", async () => {
  const { proc, events, exit, written } = fakeProcess();
  await runCommand("stop ui", async () => 3, proc);
  assert.equal(exit.code, 3);
  assert.equal(events.listenerCount("exit"), 0);
  events.emit("exit", 0);
  assert.deepEqual(written, []);
});

test("a body that throws leaves no listener, and its error reaches the caller", async () => {
  const { proc, events } = fakeProcess();
  await assert.rejects(() => runCommand("update", async () => { throw new Error("boom"); }, proc), { message: "boom" });
  assert.equal(events.listenerCount("exit"), 0);
});
