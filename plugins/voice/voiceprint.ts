// @ts-check
/**
 * module: only the enrolled person is heard. Each utterance's speaker embedding is compared with the voiceprint enrolled once (`enrol.ts`), and one that does not match is dropped unheard
 *
 * OFF-THE-SHELF, AND ON THIS MACHINE: the embedding model is WeSpeaker ResNet34 (VoxCeleb, English), run by sherpa-onnx, an optional dependency. Nothing is sent anywhere. The voiceprint is the
 * mean of the enrolment's embeddings, each scaled to length 1: 256 numbers that describe the voice, from which no audio can be made back. Measured on a MacBook microphone (2026-12-16): the owner's
 * utterances, half a second ("Stop.") to four seconds, scored 0.53 to 0.92; a video's voices -0.03 to 0.21; six synthetic voices -0.09 to 0.16; a cough 0.09. Hence the default threshold, 0.35.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { SAMPLE_RATE } from "./levels.ts";
import type { CaptureSource } from "./settings.ts";

/** The embedding model, pinned by its digest: k2-fsa's release of WeSpeaker's VoxCeleb ResNet34. */
export const VOICEPRINT_MODEL = Object.freeze({
  file: "wespeaker_en_voxceleb_resnet34.onnx",
  url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/wespeaker_en_voxceleb_resnet34.onnx",
  sha256: "6928c40c3b5c695352998c261cb6f2250c4e52a991e324c0f63c2e10fe7c31f8",
});
const FULL_SCALE = 32_768;

/** What turns 16 kHz speech into a speaker embedding. */
export type Embed = (samples: Float32Array) => ArrayLike<number>;
/** A voiceprint, with the `capture` it was recorded through. One kept before `capture` was recorded was recorded through ffmpeg: no other enrolment existed then. */
export type Voiceprint = Readonly<{ model: string; embedding: readonly number[]; capture?: CaptureSource }>;

/** What the voiceprint `print` was recorded through: ffmpeg when it does not say. */
export const captureOfPrint = (print: Voiceprint): CaptureSource => print.capture ?? "ffmpeg";

/** Where the voiceprint of the state directory `stateDir` is kept. */
export const voiceprintPath = (stateDir: string): string => join(stateDir, "voice", "voiceprint.json");
/** Where the embedding model of the state directory `stateDir` is kept. */
export const modelPath = (stateDir: string): string => join(stateDir, "voice", "models", VOICEPRINT_MODEL.file);

/** The voiceprint of `embeddings`, without those that score under `outlierBelow` against the mean of the others: a cough or a voice in the room during enrolment. */
export function voiceprintOf(embeddings: readonly ArrayLike<number>[], outlierBelow: number): Readonly<{ embedding: number[]; kept: number }> {
  const kept = embeddings.filter((embedding, at) => similarity(embedding, averaged(embeddings.filter((_, other) => other !== at))) >= outlierBelow);
  return { embedding: averaged(kept.length > 0 ? kept : embeddings), kept: kept.length };
}

/** The cosine similarity of the embeddings `first` and `second`: near 1 for one voice, near 0 for two unrelated ones. */
export function similarity(first: ArrayLike<number>, second: ArrayLike<number>): number {
  let [dot, firstSquares, secondSquares] = [0, 0, 0];
  for (let at = 0; at < first.length; at += 1) [dot, firstSquares, secondSquares] = [dot + first[at] * second[at], firstSquares + first[at] ** 2, secondSquares + second[at] ** 2];
  return dot / Math.sqrt(firstSquares * secondSquares);
}

/** The mean of `embeddings`, each scaled to length 1 first, so a long clip counts no more than a short one. */
export function averaged(embeddings: readonly ArrayLike<number>[]): number[] {
  const scaled = embeddings.map(unitLength);
  return scaled[0].map((_, at) => scaled.reduce((sum, embedding) => sum + embedding[at], 0) / embeddings.length);
}

/** `embedding` scaled to length 1. */
function unitLength(embedding: ArrayLike<number>): number[] {
  const values = Array.from(embedding);
  const length = Math.hypot(...values);
  return values.map((value) => value / length);
}

/** `samples` from the microphone as the model takes them: from -1 to 1. */
export const floatSamples = (samples: Int16Array): Float32Array => Float32Array.from(samples, (sample) => sample / FULL_SCALE);

/** Whether an utterance is the enrolled person's: its similarity to the voiceprint is at least the threshold. A refusal is logged with its score, never with what was said. */
export class VoiceMatch {
  readonly #embed: Embed;
  readonly #print: readonly number[];
  readonly #threshold: number;
  readonly #log: (line: string) => void;

  constructor({ embed, print, threshold, log }: Readonly<{ embed: Embed; print: readonly number[]; threshold: number; log: (line: string) => void }>) {
    [this.#embed, this.#print, this.#threshold, this.#log] = [embed, print, threshold, log];
  }

  /** Whether `samples` are the enrolled person speaking. */
  matches(samples: Int16Array): boolean {
    const score = similarity(this.#embed(floatSamples(samples)), this.#print);
    if (score < this.#threshold) this.#log(`voice: not the enrolled voice (${score.toFixed(2)} under ${this.#threshold}), ignored`);
    return score >= this.#threshold;
  }
}

type SherpaStream = { acceptWaveform: (wave: { sampleRate: number; samples: Float32Array }) => void; inputFinished: () => void };
type SherpaExtractor = { createStream: () => SherpaStream; compute: (stream: SherpaStream) => Float32Array };
type Sherpa = { SpeakerEmbeddingExtractor: new (config: { model: string; numThreads: number; debug: boolean }) => SherpaExtractor };

/** The embedder of the model at `path`, run by sherpa-onnx. THROWS a refusal when sherpa-onnx-node is not installed, or the model cannot be loaded. */
export function sherpaEmbed(path: string): Embed {
  const extractor = new (sherpa().SpeakerEmbeddingExtractor)({ model: path, numThreads: 1, debug: false });
  return (samples) => {
    const stream = extractor.createStream();
    stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples });
    stream.inputFinished();
    return Float32Array.from(extractor.compute(stream));
  };
}

function sherpa(): Sherpa {
  try {
    return createRequire(import.meta.url)("sherpa-onnx-node") as Sherpa;
  } catch (error) {
    throw Object.assign(new Error("voice: messaging.voiceprint needs sherpa-onnx-node, an optional dependency that is not installed here", { cause: error }), { refusal: true });
  }
}

/** The voiceprint enrolled in the state directory `stateDir`. THROWS a refusal when none is, or it is for another model. */
export function readVoiceprint(stateDir: string): Voiceprint {
  const print = parsedPrint(stateDir);
  if (print.model !== VOICEPRINT_MODEL.file) throw refusal(`the voiceprint is for ${print.model}, not ${VOICEPRINT_MODEL.file}: enrol again`);
  return print;
}

function parsedPrint(stateDir: string): Voiceprint {
  try {
    return JSON.parse(readFileSync(voiceprintPath(stateDir), "utf8")) as Voiceprint;
  } catch (error) {
    throw Object.assign(refusal(`messaging.voiceprint is on, and no voiceprint is enrolled at ${voiceprintPath(stateDir)}: run plugins/voice/enrol.ts`), { cause: error });
  }
}

const refusal = (text: string): Error => Object.assign(new Error(`voice: ${text}`), { refusal: true });

/** Keeps `embedding`, recorded through `capture`, as the voiceprint of the state directory `stateDir`, written whole or not at all. */
export function writeVoiceprint(stateDir: string, embedding: readonly number[], capture: CaptureSource): void {
  const path = voiceprintPath(stateDir);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.partial`, `${JSON.stringify({ model: VOICEPRINT_MODEL.file, capture, embedding })}\n`, { mode: 0o600 });
  renameSync(`${path}.partial`, path);
}

/** Whether `bytes` are the pinned model. */
export const isPinnedModel = (bytes: Uint8Array): boolean => createHash("sha256").update(bytes).digest("hex") === VOICEPRINT_MODEL.sha256;
