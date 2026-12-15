// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Capture, captureArgs, captureFrames, RESTART_AFTER_MS, SILENT_FRAMES, SILENT_RETRY_MS } from "./capture.ts";
import type { Started } from "./fake-child.ts";
import { FakeProcesses } from "./fake-processes.ts";
import { FRAME_MS, FRAME_SAMPLES } from "./levels.ts";

const FRAME_BYTES = FRAME_SAMPLES * 2;
const settle = () => new Promise<void>((resolve) => { setImmediate(resolve); });

/** Frames of `count` times 30 ms, each sample `sample`. */
const framesOf = (count: number, sample: number) => {
  const audio = Buffer.alloc(FRAME_BYTES * count);
  if (sample !== 0) for (let at = 0; at < audio.length; at += 2) audio.writeInt16LE(sample, at);
  return audio;
};

/** A capture of the program at `binary` that tells what the microphone does, in order. */
function watched(binary = "/opt/homebrew/opt/node/bin/node") {
  const told: string[] = [];
  return { told, ...capture([], { binary, onSilence: () => told.push("silent"), onHearing: () => told.push("hearing") }) };
}

function capture(missing: string[] = [], extra: Partial<Capture> = {}) {
  const processes = new FakeProcesses({ missing });
  const controller = new AbortController();
  const logged: string[] = [];
  const slept: number[] = [];
  const frames: Int16Array[] = [];
  const done = (async () => {
    for await (const frame of captureFrames({ device: "0", processes, signal: controller.signal, log: (line) => logged.push(line), sleep: async (ms) => { slept.push(ms); }, ...extra })) frames.push(frame);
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

test("100 frames of nothing but zeros, 3 s, end the run, say which program lacks the grant, tell onSilence once and wait 30 s before the next run", async () => {
  const { processes, controller, told, logged, slept, frames, done } = watched();
  const first = await running(processes.started, 1);
  first.stdout.write(framesOf(SILENT_FRAMES, 0));
  await running(processes.started, 2);
  assert.equal(processes.isAlive(first.pid as number), false, "the run that heard nothing is killed");
  assert.deepEqual(told, ["silent"]);
  assert.equal(slept.reduce((sum, piece) => sum + piece, 0), SILENT_RETRY_MS, "30 s, and not the second a failed ffmpeg waits");
  assert.deepEqual(logged, ["voice: the microphone gives digital silence: macOS has not granted the microphone to /opt/homebrew/opt/node/bin/node"]);
  assert.equal(frames.length, SILENT_FRAMES - 1, "the frames before the hundredth were passed on, as the VAD hears them");
  controller.abort();
  await done;
});

test("the same silence in the next run says nothing new, and the process is never ended: it keeps trying every 30 s", async () => {
  const { processes, controller, told, logged, slept, done } = watched();
  for (const run of [1, 2]) (await running(processes.started, run)).stdout.write(framesOf(SILENT_FRAMES, 0));
  await running(processes.started, 3);
  assert.deepEqual([told, logged.length, slept.reduce((sum, piece) => sum + piece, 0)], [["silent"], 1, 2 * SILENT_RETRY_MS]);
  controller.abort();
  await done;
});

test("a frame with any sound is hearing, told once and not for each frame, and again after a silence", async () => {
  const { processes, controller, told, done } = watched();
  const first = await running(processes.started, 1);
  first.stdout.write(framesOf(3, 1));
  while (told.length < 1) await settle();
  first.stdout.write(framesOf(5, 40));
  await settle();
  assert.deepEqual(told, ["hearing"]);
  first.end(1);
  const second = await running(processes.started, 2);
  second.stdout.write(framesOf(SILENT_FRAMES, 0));
  const third = await running(processes.started, 3);
  third.stdout.write(framesOf(1, 7));
  while (told.length < 3) await settle();
  assert.deepEqual(told, ["hearing", "silent", "hearing"]);
  controller.abort();
  await done;
});

test("99 frames of zeros and then a sound are not silence: nothing is killed, said or waited for", async () => {
  const { processes, controller, told, logged, slept, frames, done } = watched();
  const first = await running(processes.started, 1);
  first.stdout.write(Buffer.concat([framesOf(SILENT_FRAMES - 1, 0), framesOf(1, 3), framesOf(SILENT_FRAMES - 1, 0)]));
  while (frames.length < 2 * SILENT_FRAMES - 1) await settle();
  assert.deepEqual([told, logged, slept, processes.isAlive(first.pid as number)], [["hearing"], [], [], true]);
  controller.abort();
  await done;
});

test("it works as before with no one listening for silence or hearing", async () => {
  const { processes, controller, slept, done } = capture();
  (await running(processes.started, 1)).stdout.write(framesOf(SILENT_FRAMES, 0));
  await running(processes.started, 2);
  assert.equal(slept.reduce((sum, piece) => sum + piece, 0), SILENT_RETRY_MS);
  controller.abort();
  await done;
});

test("a stop during the 30 s wait ends it at once, not after the whole of it", async () => {
  const controller = new AbortController();
  const slept: number[] = [];
  const processes = new FakeProcesses();
  const done = (async () => {
    for await (const frame of captureFrames({ device: "0", processes, signal: controller.signal, log: () => {}, sleep: async (ms) => { slept.push(ms); if (slept.length === 3) controller.abort(); } })) void frame;
  })();
  (await running(processes.started, 1)).stdout.write(framesOf(SILENT_FRAMES, 0));
  await done;
  assert.deepEqual(slept, [1000, 1000, 1000], "three pieces of a second, and then the abort");
});

test("digital silence is 3 s: the ticket's number, and not whatever the constant says", () => {
  assert.equal(SILENT_FRAMES * FRAME_MS, 3000);
  assert.equal(SILENT_RETRY_MS, 30_000);
});
