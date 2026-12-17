// @ts-check
/**
 * module: enrolment of the voice `messaging.voiceprint` hears: the lines a person reads, their recording cut into utterances, and the voiceprint made of them (`voiceprint.ts`)
 *
 * The lines mix short commands with sentences, said close to the microphone and from an arm's length away, since those are what the listener must later hear. Only sentences of a second and a
 * half or more make the voiceprint, as a short one says less about a voice; every utterance is scored against it, so the person sees their short commands pass too.
 */
import { FRAME_SAMPLES, SAMPLE_RATE } from "./levels.ts";
import type { Segment } from "./utterance.ts";
import { Vad } from "./vad.ts";
import { type Embed, floatSamples, similarity, voiceprintOf } from "./voiceprint.ts";

/** What the person reads, in three groups: close and at normal volume, an arm's length away and quieter, then casually. */
export const ENROL_LINES = Object.freeze([
  "Close to the microphone, at normal volume:", "Hey Claude.", "Stop.", "Hey Claude, what's the board doing right now?", "Stop listening.",
  "Can you check whether the release went out this morning?",
  "Now lean back, about an arm's length away, a bit quieter:", "Hey Claude.", "Stop.", "Show me the open pull requests for the UI platform.", "Go to sleep.",
  "Back to normal, casually:", "Okay, thanks, that's useful. Tell me more about the failed run.", "Hey Claude, retry the run on the auth ticket.", "Stop.", "That's all for now.",
]);
/** How long enrolment records: the lines take about a minute, with time to spare. */
export const ENROL_SECONDS = 75;
const ENROL_MIN_MS = 1000;
const ENROL_MIN_SENTENCES = 5;
/** A sentence that scores under this against the others is not the person (a cough, a voice in the room) and is left out of the voiceprint. */
const OUTLIER_BELOW = 0.4;
/** The pause between two read lines: shorter than the listener's, so each line is an utterance of its own. */
const LINE_PAUSE_MS = 600;
const TRAILING_SILENCE_FRAMES = 40;

/** The utterances in `samples`, 16 kHz mono, cut as the listener cuts them, with a pause of {@link LINE_PAUSE_MS} between lines. */
export function segmentsOf(samples: Int16Array): Segment[] {
  const vad = new Vad();
  const silence = Array.from({ length: TRAILING_SILENCE_FRAMES }, () => new Int16Array(FRAME_SAMPLES));
  return [...framesOf(samples), ...silence].map((frame) => vad.push(frame, { endSilenceMs: LINE_PAUSE_MS })).filter((segment) => segment !== null);
}

/** `samples` in whole frames, the last part frame dropped. */
function framesOf(samples: Int16Array): Int16Array[] {
  return Array.from({ length: Math.floor(samples.length / FRAME_SAMPLES) }, (_, at) => samples.subarray(at * FRAME_SAMPLES, (at + 1) * FRAME_SAMPLES));
}

export type Enrolment = Readonly<{ embedding: number[]; sentences: number; used: number; scores: readonly number[] }>;

/**
 * The voiceprint of `segments`, by `embed`: of their sentences, without any that is not the person; and each utterance's score against it.
 * THROWS when fewer than {@link ENROL_MIN_SENTENCES} sentences were heard.
 */
export function enrolmentOf(segments: readonly Segment[], embed: Embed): Enrolment {
  const sentences = segments.filter((segment) => segment.voicedMs >= ENROL_MIN_MS);
  if (sentences.length < ENROL_MIN_SENTENCES) throw new Error(tooFewSentences(segments, sentences.length));
  const { embedding, kept } = voiceprintOf(sentences.map((segment) => embed(floatSamples(segment.samples))), OUTLIER_BELOW);
  return { embedding, sentences: sentences.length, used: kept, scores: segments.map((segment) => similarity(embed(floatSamples(segment.samples)), embedding)) };
}

/** Why `segments`, of which `heard` were long enough, are too few: with how long each was voiced, so a failed enrolment says what it heard, and nothing it heard said. */
function tooFewSentences(segments: readonly Segment[], heard: number): string {
  const lengths = segments.map((segment) => (segment.voicedMs / 1000).toFixed(1)).join(" ");
  return `voice: heard ${heard} sentences of a second or more, and enrolment needs ${ENROL_MIN_SENTENCES}: read the lines again, closer to the microphone (voiced seconds of each thing heard: ${lengths || "none"})`;
}

/** Where an enrolment's recording comes from: a microphone through ffmpeg, or the voice helper whose socket is in the state directory `helper`. */
export type EnrolSource = Readonly<{ device: string } | { helper: string }>;

/** How each source is recorded, for {@link ENROL_SECONDS}: `device` through ffmpeg; `helper` as frames, which {@link framesFor} gathers. */
export type Recorders = Readonly<{ device: (device: string) => Promise<Int16Array>; helper: (stateDir: string, signal: AbortSignal) => AsyncIterable<Int16Array> }>;

/**
 * The source the command line `args` names, with `stateDir` the state directory: the voice helper with `--helper`, else `--device`, or the default input.
 * @param args the command line after `voice:enrol`
 * @param stateDir the state directory the helper's socket is in
 */
export function enrolSourceOf(args: readonly string[], stateDir: string): EnrolSource {
  if (args.includes("--helper")) return { helper: stateDir };
  return { device: args.includes("--device") ? args[args.indexOf("--device") + 1] ?? "default" : "default" };
}

/**
 * The recording of `source`, made by `recorders`.
 * @param source where it comes from
 * @param recorders how each source is recorded
 */
export async function recordingOf(source: EnrolSource, recorders: Recorders): Promise<Int16Array> {
  if ("device" in source) return recorders.device(source.device);
  const controller = new AbortController();
  return framesFor(recorders.helper(source.helper, controller.signal), ENROL_SECONDS * SAMPLE_RATE, controller);
}

/**
 * The first `samples` of `frames`, joined, and then `controller` aborted, which ends the recording.
 * @param frames what is recorded, frame by frame
 * @param samples how many samples to keep
 * @param controller what ends the recording once there are enough
 */
export async function framesFor(frames: AsyncIterable<Int16Array>, samples: number, controller: AbortController): Promise<Int16Array> {
  const all = new Int16Array(samples);
  let at = 0;
  for await (const frame of frames) {
    at = keptAt(all, frame, at);
    if (at >= samples) break;
  }
  controller.abort();
  return all.subarray(0, at);
}

/**
 * Copies as much of `frame` as fits into `all` at `at`, and answers where the next frame goes.
 * @param all the recording being filled
 * @param frame the frame just recorded
 * @param at where it goes
 */
function keptAt(all: Int16Array, frame: Int16Array, at: number): number {
  const kept = frame.subarray(0, all.length - at);
  all.set(kept, at);
  return at + kept.length;
}
