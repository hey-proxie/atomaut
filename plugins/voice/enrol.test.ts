// @ts-check
/** Enrolment: the recording cut into lines, and the voiceprint made of the sentences among them. The embedder is a stand-in that tells two voices by their loudness. */
import { spawnSync } from "node:child_process";
import { mkdtempSync as makeTemporary, rmSync } from "node:fs";
import { tmpdir as osTemporary } from "node:os";
import { join as joinPath } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENROL_SECONDS, enrolSourceOf, enrolmentOf, framesFor, recordingOf, segmentsOf } from "./enrol.ts";
import { SAMPLE_RATE } from "./levels.ts";
import type { Embed } from "./voiceprint.types.ts";

const OWNER = 8000;
const OTHER = 3000;

/** A recording of `lines`, each [loudness, seconds], with a second of silence after each. */
function recording(lines: readonly (readonly [number, number])[]): Int16Array {
  const parts = lines.flatMap(([loudness, seconds]) => [tone(loudness, seconds), new Int16Array(SAMPLE_RATE)]);
  return Int16Array.from(parts.flatMap((part) => [...part]));
}

const tone = (loudness: number, seconds: number): Int16Array => Int16Array.from({ length: Math.round(seconds * SAMPLE_RATE) }, (_, at) => (at % 2 === 0 ? loudness : -loudness));
/** The embedding of `samples`: the owner's loudness is one voice, anything else another. */
const embed: Embed = (samples) => (peakOf(samples) > 0.2 ? [1, 0] : [0, 1]);

/** The largest sample of `samples`, or 0 when there are none. */
function peakOf(samples: Float32Array | readonly number[]): number {
  let most = 0;
  for (const sample of samples) most = Math.max(most, sample);
  return most;
}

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

test("a line of one second counts as a sentence, and one just under does not: five one-second lines enrol", () => {
  const lines = Array.from({ length: 5 }, () => [OWNER, 1] as const);
  const enrolment = enrolmentOf(segmentsOf(recording(lines)), embed);
  assert.equal(enrolment.sentences, 5);
});

test("a refused enrolment says how long each thing it heard was voiced, so it is clear why", () => {
  const lines = [[OWNER, 1], [OWNER, 1], [OWNER, 1], [OWNER, 1], [OWNER, 0.9]] as const;
  assert.throws(() => enrolmentOf(segmentsOf(recording(lines)), embed), /heard 4 sentences of a second or more, .*\(voiced seconds of each thing heard: 1\.0 1\.0 1\.0 1\.0 0\.9\)$/);
});

test("--helper enrols from the voice helper in the state directory, and its frames are the recording; without it, the device is recorded", async () => {
  assert.deepEqual(enrolSourceOf(["--helper"], "/state"), { helper: "/state" });
  assert.deepEqual(enrolSourceOf(["--device", "MacBook Pro Microphone"], "/state"), { device: "MacBook Pro Microphone" });
  assert.deepEqual(enrolSourceOf([], "/state"), { device: "default" });
  const asked: string[] = [];
  const recorders = {
    device: async (device: string) => { asked.push(`device ${device}`); return new Int16Array(3); },
    helper: async function* (stateDirectory: string) { asked.push(`helper ${stateDirectory}`); for (;;) yield tone(OWNER, 1); },
  };
  const helped = await recordingOf({ helper: "/state" }, recorders);
  assert.equal(helped.length, ENROL_SECONDS * SAMPLE_RATE);
  assert.equal(helped[0], OWNER);
  const device = await recordingOf({ device: "default" }, recorders);
  assert.equal(device.length, 3);
  assert.deepEqual(asked, ["helper /state", "device default"]);
});

/** Ten frames of two samples each, the frame's number in both. */
async function* countedFrames(): AsyncIterable<Int16Array> {
  for (let sent = 0; sent < 10; sent += 1) yield Int16Array.from([sent, sent]);
}

test("the helper's frames are kept until there are enough, and then the recording is ended", async () => {
  const controller = new AbortController();
  const kept = await framesFor(countedFrames(), 5, controller);
  assert.deepEqual([...kept], [0, 0, 1, 1, 2]);
  assert.equal(controller.signal.aborted, true);
});

test("the voice:enrol command, run as a program, gets as far as fetching the model: every constant it needs is set before it runs (it once stopped at once on RECORDERS)", () => {
  const stateDirectory = makeTemporary(joinPath(osTemporary(), "voice-enrol-command-"));
  const offline = "data:text/javascript,globalThis.fetch=()=>Promise.reject(new Error('offline in this test'))";
  const run = spawnSync(process.execPath, ["--import", offline, new URL("./enrol-command.ts", import.meta.url).pathname, "--helper", "--state-dir", stateDirectory], { encoding: "utf8", timeout: 30_000 });
  rmSync(stateDirectory, { recursive: true, force: true });
  assert.doesNotMatch(run.stderr, /before initialization/);
  assert.match(run.stderr, /offline in this test/);
  assert.equal(run.status, 1);
});
