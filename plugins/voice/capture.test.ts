// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { captureArgs, captureFrames, RESTART_AFTER_MS } from "./capture.ts";
import type { Started } from "./fake-child.ts";
import { FakeProcesses } from "./fake-processes.ts";
import { FRAME_SAMPLES } from "./levels.ts";

const FRAME_BYTES = FRAME_SAMPLES * 2;
const settle = () => new Promise<void>((resolve) => { setImmediate(resolve); });

function capture(missing: string[] = []) {
  const processes = new FakeProcesses({ missing });
  const controller = new AbortController();
  const logged: string[] = [];
  const slept: number[] = [];
  const frames: Int16Array[] = [];
  const done = (async () => {
    for await (const frame of captureFrames({ device: "0", processes, signal: controller.signal, log: (line) => logged.push(line), sleep: async (ms) => { slept.push(ms); } })) frames.push(frame);
  })();
  return { processes, controller, logged, slept, frames, done };
}

const running = async (started: Started[], count: number) => {
  while (started.length < count) await settle();
  return started[count - 1];
};

test("ffmpeg records 16 kHz mono PCM from the avfoundation audio device onto its output, never into a file", () => {
  assert.deepEqual(captureArgs("2"), ["-hide_banner", "-loglevel", "error", "-f", "avfoundation", "-i", ":2", "-ar", "16000", "-ac", "1", "-f", "s16le", "-"]);
});

test("its output is read as frames of 30 ms however it is cut into chunks, and abort kills it", async () => {
  const { processes, controller, frames, done } = capture();
  const ffmpeg = await running(processes.started, 1);
  assert.deepEqual([ffmpeg.program, ffmpeg.args], ["ffmpeg", captureArgs("0")]);
  const audio = Buffer.alloc(FRAME_BYTES * 2 + 10);
  audio.writeInt16LE(1234, FRAME_BYTES);
  ffmpeg.stdout.write(audio.subarray(0, 7));
  ffmpeg.stdout.write(audio.subarray(7));
  while (frames.length < 2) await settle();
  assert.deepEqual([frames.length, frames[0].length, frames[1][0]], [2, FRAME_SAMPLES, 1234]);
  controller.abort();
  await done;
  assert.equal(processes.isAlive(ffmpeg.pid as number), false);
});

test("an ffmpeg that exits is started again after a second, with what it said", async () => {
  const { processes, controller, logged, slept, done } = capture();
  const first = await running(processes.started, 1);
  first.stderr.write("Input/output error\n");
  await settle();
  first.end(1);
  await running(processes.started, 2);
  controller.abort();
  await done;
  assert.deepEqual([slept, logged], [[RESTART_AFTER_MS], ["voice: ffmpeg exited with 1: Input/output error; starting it again in 1 s"]]);
});

test("no ffmpeg is a refusal and not a loop", async () => {
  const { done, slept } = capture(["ffmpeg"]);
  await assert.rejects(done, (error: Error & { refusal?: boolean }) => error.refusal === true && /ffmpeg is not on PATH/.test(error.message));
  assert.deepEqual(slept, []);
});
