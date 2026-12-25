// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { FRAME_MS, FRAME_SAMPLES, levelDatabase, VAD } from "./levels.ts";
import type { Segment } from "./utterance.ts";
import { Vad } from "./vad.ts";

/** A frame whose RMS level is `db` dBFS. */
function frameAt(database: number): Int16Array {
  const amplitude = Math.round(32_768 * 10 ** (database / 20));
  return Int16Array.from({ length: FRAME_SAMPLES }, (_, at) => (at % 2 === 0 ? amplitude : -amplitude));
}
const QUIET = frameAt(-70);
const SPEECH = frameAt(-20);

/** Pushes `count` copies of `frame` into `vad`, in the way `options` say, and returns the segments that ended. */
function push(vad: Vad, frame: Int16Array, { count, ...options }: { count: number; overPlayback?: boolean; endSilenceMs?: number }): Segment[] {
  return Array.from({ length: count }, () => vad.push(frame, options)).filter((segment) => segment !== null);
}
const framesOf = (ms: number) => Math.ceil(ms / FRAME_MS);
/** Enough silence to end an utterance at the default pause. */
const END = framesOf(VAD.endSilenceMs);

test("levelDb reads the RMS level in dBFS", () => {
  assert.equal(Math.round(levelDatabase(frameAt(-20))), -20);
  assert.equal(levelDatabase(new Int16Array(FRAME_SAMPLES)), -Infinity);
});

test("an utterance ends after the default 1.5 s of silence and carries 300 ms from before it began", () => {
  assert.equal(VAD.endSilenceMs, 1500, "a pause for thought inside a sentence does not end it");
  const vad = new Vad();
  assert.deepEqual(push(vad, QUIET, { count: 50 }), []);
  assert.deepEqual(push(vad, SPEECH, { count: 20 }), []);
  assert.equal(vad.active, true);
  assert.deepEqual(push(vad, QUIET, { count: framesOf(VAD.endSilenceMs) - 1 }), [], "not before the silence is long enough");
  const [segment] = push(vad, QUIET, { count: 1 });
  assert.equal(vad.active, false);
  assert.equal(segment.voicedMs, 20 * FRAME_MS);
  assert.equal(segment.samples.length, (framesOf(VAD.preRollMs) + 20 + framesOf(VAD.endSilenceMs)) * FRAME_SAMPLES);
});

test("two loud frames do not start an utterance, and a level between the thresholds neither starts nor ends one", () => {
  const vad = new Vad();
  push(vad, SPEECH, { count: VAD.startFrames - 1 });
  push(vad, QUIET, { count: 1 });
  push(vad, frameAt(-48), { count: 20 });
  assert.equal(vad.active, false, "-48 dBFS is below the start threshold");
  push(vad, SPEECH, { count: VAD.startFrames });
  assert.deepEqual(push(vad, frameAt(-48), { count: 100 }), [], "and above the end threshold");
  assert.equal(vad.active, true);
});

test("an utterance is cut at 30 s", () => {
  const [segment] = push(new Vad(), SPEECH, { count: framesOf(VAD.maxMs) + 10 });
  assert.equal(segment.voicedMs, framesOf(VAD.maxMs) * FRAME_MS);
});

test("a blip is dropped, and so is an utterance too quiet to be worth transcribing", () => {
  const vad = new Vad();
  push(vad, SPEECH, { count: 5 });
  assert.deepEqual(push(vad, QUIET, { count: END }), [], "150 ms");
  push(vad, frameAt(-43), { count: 20 });
  assert.deepEqual(push(vad, QUIET, { count: END }), [], "loud enough to start, below the energy gate");
  push(vad, frameAt(-38), { count: 20 });
  assert.equal(push(vad, QUIET, { count: END }).length, 1);
});

test("over a playing reply both thresholds are raised, and the segment says it began over it", () => {
  const vad = new Vad();
  push(vad, frameAt(-35), { count: 20, overPlayback: true });
  assert.equal(vad.active, false);
  push(vad, SPEECH, { count: 20, overPlayback: true });
  const [segment] = push(vad, QUIET, { count: END, overPlayback: true });
  assert.equal(segment.overPlayback, true);
});

test("reset forgets the utterance in progress and the pre-roll", () => {
  const vad = new Vad();
  push(vad, SPEECH, { count: 20 });
  vad.reset();
  assert.equal(vad.active, false);
  push(vad, SPEECH, { count: 10 });
  const [segment] = push(vad, QUIET, { count: END });
  assert.equal(segment.samples.length, (10 + framesOf(VAD.endSilenceMs)) * FRAME_SAMPLES);
});

test("an utterance given endSilenceMs as it begins ends after that silence, and not before", () => {
  const vad = new Vad();
  push(vad, SPEECH, { count: 20, endSilenceMs: 2000 });
  assert.deepEqual(push(vad, QUIET, { count: framesOf(2000) - 1 }), [], "not before 2 s, though the frames after it began name no pause");
  assert.equal(push(vad, QUIET, { count: 1 }).length, 1);
  const short = new Vad();
  push(short, SPEECH, { count: 20, endSilenceMs: 300 });
  assert.equal(push(short, QUIET, { count: framesOf(300) }).length, 1, "a shorter pause ends it sooner");
});
