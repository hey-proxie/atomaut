import assert from "node:assert/strict";
import { test } from "node:test";

import { inProcess } from "../stand-ins/in-process-command.test.support.ts";
import { CommandStopError, exitCodeOf } from "./command-end.ts";

test("a command ends with the number it answers, and with 0 when it answers none", async () => {
  const answering = await inProcess(() => exitCodeOf(() => 3));
  const silent = await inProcess(() => exitCodeOf(async () => undefined));
  assert.deepEqual([answering.status, silent.status], [3, 0]);
});

test("a command that sets the process's exit code and answers nothing ends with that code", async () => {
  const ran = await inProcess(() => exitCodeOf(() => { process.exitCode = 4; }));
  assert.equal(ran.status, 4);
});

test("a command that stops says its reason on stderr, once, and ends with the reason's code", async () => {
  const ran = await inProcess(() => exitCodeOf(async () => { throw new CommandStopError("CANNOT ASK: no log", 2); }));
  assert.deepEqual(ran, { status: 2, stdout: "", stderr: "CANNOT ASK: no log\n" });
});

test("an error that is no stop is not turned into an exit code", async () => {
  await assert.rejects(inProcess(() => exitCodeOf(() => { throw new TypeError("a bug"); })), /^TypeError: a bug$/);
});
