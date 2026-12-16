// @ts-check
/** Enrolment: the recording cut into lines, and the voiceprint made of the sentences among them. The embedder is a stand-in that tells two voices by their loudness. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { enrolmentOf, segmentsOf } from "./enrol.ts";
import { SAMPLE_RATE } from "./levels.ts";
import type { Embed } from "./voiceprint.ts";

const OWNER = 8000;
const OTHER = 3000;

/** A recording of `lines`, each [loudness, seconds], with a second of silence after each. */
function recording(lines: readonly (readonly [number, number])[]): Int16Array {
  const parts = lines.flatMap(([loudness, seconds]) => [tone(loudness, seconds), new Int16Array(SAMPLE_RATE)]);
  return Int16Array.from(parts.flatMap((part) => Array.from(part)));
}

const tone = (loudness: number, seconds: number): Int16Array => Int16Array.from({ length: Math.round(seconds * SAMPLE_RATE) }, (_, at) => (at % 2 === 0 ? loudness : -loudness));
/** The embedding of `samples`: the owner's loudness is one voice, anything else another. */
const embed: Embed = (samples) => (samples.reduce((most, sample) => Math.max(most, sample), 0) > 0.2 ? [1, 0] : [0, 1]);

test("the recording is cut into one utterance per line read", () => {
  assert.equal(segmentsOf(recording([[OWNER, 0.5], [OWNER, 2], [OWNER, 3]])).length, 3);
});

test("the voiceprint is made of the person's sentences, without a voice that is not theirs, and every line is scored against it", () => {
  const lines = [[OWNER, 0.5], [OWNER, 2], [OWNER, 2], [OTHER, 2], [OWNER, 2.5], [OWNER, 2], [OWNER, 3]] as const;
  const enrolment = enrolmentOf(segmentsOf(recording(lines)), embed);
  assert.deepEqual([enrolment.sentences, enrolment.used], [6, 5]);
  assert.deepEqual(enrolment.scores.map((score) => Math.round(score)), [1, 1, 1, 0, 1, 1, 1]);
});

test("too few sentences are refused, saying how many were heard", () => {
  assert.throws(() => enrolmentOf(segmentsOf(recording([[OWNER, 2], [OWNER, 2], [OWNER, 0.5]])), embed), /heard 2 sentences .* needs 5/);
});
