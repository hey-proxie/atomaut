// @ts-check
/** The voiceprint's arithmetic, its file, and the match the listener asks. The model itself is not run here: the embedder is a stand-in. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import type { RefusalError } from "../index.types.ts";
import { averaged, captureOfPrint, isPinnedModel, readVoiceprint, similarity, VoiceMatch, voiceprintOf, voiceprintPath, writeVoiceprint } from "./voiceprint.ts";

const scratch = mkdtempSync(join(tmpdir(), "voice-print-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

test("similarity is 1 for one direction whatever the length, 0 at right angles, and averaged gives each embedding the same weight", () => {
  assert.equal(similarity([1, 2], [2, 4]).toFixed(6), "1.000000");
  assert.equal(similarity([1, 0], [0, 3]), 0);
  assert.deepEqual(averaged([[10, 0], [0, 1]]), [0.5, 0.5]);
});

test("the voiceprint leaves out an enrolment clip that is not the person, and keeps the rest", () => {
  const { embedding, kept } = voiceprintOf([[1, 0.1], [1, 0], [0.9, 0.1], [0, 1]], 0.4);
  assert.equal(kept, 3);
  assert.ok(similarity(embedding, [1, 0]) > 0.99);
});

test("the match hears the enrolled voice, and logs another voice's score and nothing it said", () => {
  const logged: string[] = [];
  const match = new VoiceMatch({ embed: (samples) => (samples[0] > 0 ? [1, 0] : [0, 1]), print: [1, 0], threshold: 0.35, log: (line) => { logged.push(line); } });
  assert.deepEqual([match.matches(Int16Array.of(1000)), match.matches(Int16Array.of(-1000))], [true, false]);
  assert.deepEqual(logged, ["voice: not the enrolled voice (0.00 under 0.35), ignored"]);
});

test("a voiceprint is written and read back, and none enrolled, or one for another model, is refused naming what to do", () => {
  const stateDirectory = join(scratch, "state");
  assert.throws(() => readVoiceprint(stateDirectory), (error: RefusalError) => error.refusal === true && /no voiceprint is enrolled .* run plugins\/voice\/enrolment\/enrol\.ts/.test(error.message));
  writeVoiceprint(stateDirectory, [0.5, 0.25], "helper");
  assert.deepEqual(readVoiceprint(stateDirectory).embedding, [0.5, 0.25]);
  assert.equal(captureOfPrint(readVoiceprint(stateDirectory)), "helper");
  mkdirSync(join(stateDirectory, "voice"), { recursive: true });
  writeFileSync(voiceprintPath(stateDirectory), JSON.stringify({ model: "another.onnx", embedding: [1] }));
  assert.throws(() => readVoiceprint(stateDirectory), /is for another\.onnx, not wespeaker_en_voxceleb_resnet34\.onnx: enrol again/);
});

test("a voiceprint kept before the capture was recorded counts as recorded through ffmpeg, the only enrolment there was then", () => {
  const stateDirectory = join(scratch, "old-print");
  mkdirSync(join(stateDirectory, "voice"), { recursive: true });
  writeFileSync(voiceprintPath(stateDirectory), JSON.stringify({ model: "wespeaker_en_voxceleb_resnet34.onnx", embedding: [1] }));
  assert.equal(captureOfPrint(readVoiceprint(stateDirectory)), "ffmpeg");
});

test("only the pinned model's bytes are taken as the model", () => {
  assert.equal(isPinnedModel(new TextEncoder().encode("not a model")), false);
});
