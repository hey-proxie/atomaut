// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- functions of this process alone
/** The test support that runs a command's entry in this process shows what a start would have shown, and leaves this process as it found it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { asProgram, crashingAsNode, inProcess } from "./in-process-command.test.support.ts";

test("process.exit ends the run with its code, and not this process; process.exit is put back", async () => {
  const real = process.exit;
  const ran = await inProcess(() => {
    process.stdout.write("before\n");
    process.exit(3);
  });
  assert.deepEqual(ran, { status: 3, stdout: "before\n", stderr: "" });
  assert.equal(process.exit, real);
});

test("the streams, a returned status, `process.exitCode` and the environment are the run's own", async () => {
  const before = { code: process.exitCode, value: process.env.IN_PROCESS_PROBE };
  const ran = await inProcess(() => {
    console.error(process.env.IN_PROCESS_PROBE);
    process.exitCode = 2;
  }, { IN_PROCESS_PROBE: "set" });
  assert.deepEqual(ran, { status: 2, stdout: "", stderr: "set\n" });
  const four = await inProcess(() => 4);
  assert.equal(four.status, 4);
  assert.deepEqual({ code: process.exitCode, value: process.env.IN_PROCESS_PROBE }, before);
});

test("an error that is not an exit is the run's to throw", async () => {
  await assert.rejects(inProcess(() => Promise.reject(new Error("broke"))), /broke/);
});

test("asProgram gives the run the argv a start would, and puts argv back", async () => {
  const before = process.argv;
  const ran = await inProcess(asProgram(new URL(import.meta.url), ["--a"], (commandArguments) => console.log(process.argv[1] === import.meta.filename, process.argv.slice(2).join(","), commandArguments.join(","))));
  assert.equal(ran.stdout, "true --a --a\n");
  assert.equal(process.argv, before);
});

test("the run is in the directory given, and this process is put back", async () => {
  const before = process.cwd();
  const ran = await inProcess(() => console.log(process.cwd() === import.meta.dirname), {}, import.meta.dirname);
  assert.equal(ran.stdout, "true\n");
  assert.equal(process.cwd(), before);
});

test("an error nobody catches ends a `crashingAsNode` run with exit 1, and a process.exit keeps its code", async () => {
  const crashed = await inProcess(crashingAsNode(() => Promise.reject(new Error("broke"))));
  assert.equal(crashed.status, 1);
  assert.match(crashed.stderr, /broke/);
  const exited = await inProcess(crashingAsNode(() => process.exit(3)));
  assert.equal(exited.status, 3);
});
