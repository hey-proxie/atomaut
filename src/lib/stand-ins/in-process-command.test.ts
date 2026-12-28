/** The test support that runs a command's entry in this process shows what a start would have shown, and leaves this process as it found it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { serialize } from "node:v8";

import { asProgram, crashingAsNode, inProcess } from "./in-process-command.test.support.ts";
import type { CommandRun } from "./in-process-command.test.support.types.ts";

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

/**
 * Bytes laid out as a `node --test` report frame.
 * @param claimed the length the frame says its body has
 * @param body what follows the length
 */
function frameClaiming(claimed: number, body: string): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(claimed);
  return Buffer.concat([serialize(undefined).subarray(0, 2), length, Buffer.from(body)]);
}

const ignoreWritten = () => {};

/**
 * Runs `use` while a recorder is in place of `process.stdout.write`: it keeps each write of `frame`, with what it was called on and answers `false`.
 * Every other chunk goes on to the real write, because under `node --test` the runner's own frames come through here.
 * @param frame the chunk to keep
 * @param use what runs while the recorder is in place
 */
async function recordingWrites(frame: Buffer, use: CommandRun): Promise<unknown[][]> {
  const real = process.stdout.write;
  const passed: unknown[][] = [];
  const canWriteMore = function (this: unknown, ...words: Parameters<typeof real>): boolean {
    if ((words[0] as unknown) !== frame) return real.apply(process.stdout, words);
    passed.push([this, ...words]);
    return false;
  };
  process.stdout.write = canWriteMore as typeof real;
  await runThenRestore(real, use);
  return passed;
}

async function runThenRestore(write: typeof process.stdout.write, use: CommandRun): Promise<void> {
  try {
    await use();
  } finally {
    process.stdout.write = write;
  }
}

test("a runner frame written during a run goes to the write that was in place, with its arguments and its answer, and is not the command's output", async () => {
  const frame = frameClaiming(6, "report");
  let answer: boolean | undefined;
  let output: string | undefined;
  const passed = await recordingWrites(frame, async () => {
    const ran = await inProcess(() => {
      process.stdout.write("before\n");
      answer = process.stdout.write(frame, ignoreWritten);
      process.stdout.write("after\n");
    });
    output = ran.stdout;
  });
  assert.equal(output, "before\nafter\n");
  assert.deepEqual(passed, [[process.stdout, frame, ignoreWritten]]);
  assert.equal(answer, false);
});

test("bytes that are not a runner frame are the command's output: no header, a wrong length, or too short to have one", async () => {
  const chunks = [
    Buffer.from("plain bytes"),
    Buffer.concat([Buffer.from("ab"), frameClaiming(1, "x").subarray(2)]),
    frameClaiming(9, "short"),
    frameClaiming(1, "long"),
    serialize(undefined).subarray(0, 2),
  ];
  const ran = await inProcess(() => {
    for (const chunk of chunks) process.stdout.write(chunk);
  });
  assert.equal(ran.stdout, chunks.map(String).join(""));
});

test("a frame with an empty body is the runner's too: the header and a length of nothing", async () => {
  const frame = frameClaiming(0, "");
  let output: string | undefined;
  const passed = await recordingWrites(frame, async () => {
    const ran = await inProcess(() => void process.stdout.write(frame));
    output = ran.stdout;
  });
  assert.equal(output, "");
  assert.equal(passed.length, 1);
});
