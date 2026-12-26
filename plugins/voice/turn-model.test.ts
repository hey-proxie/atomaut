// @ts-check
/** The turn model's features and loading (`turn-model.ts`), without the model or onnxruntime-node: those are only on a machine that turned the model on. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FRAMES, MELS, TURN_MODEL, lazyFinishedTurn, whisperFeatures } from "./turn-model.ts";
import type { TurnModel } from "./turn-model.types.ts";

const scratch = mkdtempSync(join(tmpdir(), "voice-turn-model-"));
after(() => { rmSync(scratch, { recursive: true, force: true }); });

/** A second and a half of three tones, the third swelling: what the reference values below were computed from. */
function tones(): Float32Array {
  return Float32Array.from({ length: 24_000 }, (_, n) =>
    0.3 * Math.sin((2 * Math.PI * 440 * n) / 16_000) + 0.1 * Math.sin((2 * Math.PI * 1234 * n) / 16_000) + 0.05 * Math.sin((2 * Math.PI * 3100 * n) / 16_000) * (n / 24_000));
}

/** [mel, frame, value] of `tones()`, from transformers 5.3.0's `WhisperFeatureExtractor(chunk_length=8)` with `do_normalize=True`, as Smart Turn's reference calls it. */
const REFERENCE = [[34, 106, 0.324214], [56, 37, 0.766209], [50, 150, 0.020588], [54, 107, 0.533259], [33, 85, 1.055423], [26, 111, -0.111402],
  [57, 74, 0.019889], [10, 10, 1.56217], [24, 134, -0.306434], [36, 23, -0.133235], [79, 799, -0.348363], [0, 0, 1.220372]] as const;

test("the features are Whisper's: 80 mel bands of 800 frames, equal to transformers' extractor at every point checked", () => {
  const features = whisperFeatures(tones());
  assert.equal(features.length, MELS * FRAMES);
  for (const [mel, frame, value] of REFERENCE) assert.ok(Math.abs(features[mel * FRAMES + frame] - value) < 1e-4, `mel ${mel} frame ${frame}: ${features[mel * FRAMES + frame]} is not ${value}`);
});

test("only the last 8 seconds are heard: what was said before them changes nothing", () => {
  const last = tones();
  const longer = new Float32Array(16_000 * 8 + 4_000);
  longer.set(Float32Array.from({ length: 4_000 }, () => 0.9));
  longer.set(Float32Array.from({ length: 16_000 * 8 }, (_, at) => last[at % last.length]), 4_000);
  const kept = longer.subarray(4_000);
  assert.deepEqual(whisperFeatures(longer), whisperFeatures(Float32Array.from(kept)));
});

/** A model that answers 1 whatever it is given. */
const answerOne: TurnModel = async () => 1;

/** A model that answers 1 whatever it is given, loaded at once. */
const alwaysOne = async (): Promise<TurnModel> => answerOne;

/** A model that answers the next of `probabilities`, and notes the first sample of each reading in `given`. */
function modelAnswering(probabilities: number[], given: number[]): TurnModel {
  return async (samples) => {
    given.push(samples[0]);
    return probabilities.shift() ?? 0;
  };
}

/** Bytes standing for the model in these tests, and the pin they match. */
const MODEL_BYTES = new Uint8Array([7, 7, 7, 7]);
const PIN = { url: "https://example.test/model.onnx", sha256: createHash("sha256").update(MODEL_BYTES).digest("hex") };

/** A fetch that answers `bytes` and counts its calls. */
function fetchOf(bytes: Uint8Array) {
  const calls: string[] = [];
  const fake = (async (url: string) => { calls.push(url); return new Response(new Blob([Uint8Array.from(bytes)])); }) as unknown as typeof fetch;
  return { fetch: fake, calls };
}

test("a download that is not the pinned model is not kept, the reason is logged once, and every answer is null, so the pause rules decide", async () => {
  const path = join(scratch, "a", TURN_MODEL.file);
  const log: string[] = [];
  const { fetch, calls } = fetchOf(new Uint8Array([1, 2, 3]));
  const finished = lazyFinishedTurn({ path, fetch, log: (line) => { log.push(line); }, pin: PIN, load: alwaysOne });
  assert.equal(await finished(new Int16Array(160)), null);
  assert.equal(await finished(new Int16Array(160)), null);
  assert.equal(existsSync(path), false);
  assert.deepEqual(calls, [PIN.url], "downloaded once");
  assert.equal(log.length, 1);
  assert.match(log[0], /not the pinned model/);
});

test("a model that cannot be loaded (no onnxruntime-node) is logged once, and every answer is null", async () => {
  const path = join(scratch, "b", TURN_MODEL.file);
  const log: string[] = [];
  const pinned = MODEL_BYTES;
  const finished = lazyFinishedTurn({ path, fetch: fetchOf(pinned).fetch, log: (line) => { log.push(line); }, pin: PIN, load: async () => { throw new Error("needs onnxruntime-node"); } });
  assert.equal(await finished(new Int16Array(160)), null);
  assert.equal(await finished(new Int16Array(160)), null);
  assert.deepEqual(log.length, 1);
  assert.match(log[0], /needs onnxruntime-node/);
});

test("the pinned model is downloaded once and loaded once; its probability is read against 0.5, from samples scaled to -1..1", async () => {
  const path = join(scratch, "c", TURN_MODEL.file);
  const { fetch, calls } = fetchOf(MODEL_BYTES);
  const loads: string[] = [];
  const given: number[] = [];
  const probabilities = [0.9, 0.2];
  const finished = lazyFinishedTurn({ path, fetch, log: () => undefined, pin: PIN, load: async (at) => { loads.push(at); return modelAnswering(probabilities, given); } });
  assert.deepEqual([await finished(Int16Array.of(-32_768)), await finished(Int16Array.of(16_384))], [true, false]);
  assert.deepEqual(given, [-1, 0.5]);
  assert.deepEqual([calls.length, loads], [1, [path]]);
  assert.ok(existsSync(path));
});

test("a model already there and pinned is not downloaded again", async () => {
  const path = join(scratch, "d", TURN_MODEL.file);
  const { fetch } = fetchOf(MODEL_BYTES);
  await lazyFinishedTurn({ path, fetch, log: () => undefined, pin: PIN, load: alwaysOne })(new Int16Array(1));
  const again = fetchOf(new Uint8Array());
  assert.equal(await lazyFinishedTurn({ path, fetch: again.fetch, log: () => undefined, pin: PIN, load: alwaysOne })(new Int16Array(1)), true);
  assert.deepEqual(again.calls, []);
});
