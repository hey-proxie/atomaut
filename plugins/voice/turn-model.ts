/**
 * module: whether a pause ends the person's turn, read from the sound of what they said by Smart Turn v3 (pipecat-ai), not guessed from its last word
 *
 * OFF-THE-SHELF, AND ON THIS MACHINE: Smart Turn v3.2 is a Whisper Tiny encoder with a classifier head, 8 MB, run by onnxruntime-node, an optional dependency.
 * It hears a sentence trail off or a pause for thought, which the words alone cannot show (2026-12-17: "copy the command onto my" ended the turn). Without the
 * runtime or the model, the listener keeps its pause rules. Its input is Whisper's log-mel features of the last 8 seconds, computed here as Whisper's feature
 * extractor computes them (transformers' `WhisperFeatureExtractor(chunk_length=8)`, normalised).
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

/** The pinned model: Smart Turn v3.2 for the CPU, at a fixed revision of its Hugging Face repository, and its SHA-256. */
export const TURN_MODEL = Object.freeze({
  file: "smart-turn-v3.2-cpu.onnx",
  url: "https://huggingface.co/pipecat-ai/smart-turn-v3/resolve/f766f81d3cfdf7737ac64aad813d91bbfd56bf93/smart-turn-v3.2-cpu.onnx",
  sha256: "2bb026316b14a660486a75b1733cd3fbab8c2fd0314dc9af7be49f8cca967e4f",
});

/** The probability over which the model reads the turn as finished, as its reference code does. */
export const FINISHED_OVER = 0.5;

const RATE = 16_000;
const SECONDS = 8;
const SAMPLES = RATE * SECONDS;
const N_FFT = 400;
const HOP = 160;
const BINS = N_FFT / 2 + 1;
export const MELS = 80;
export const FRAMES = SAMPLES / HOP;
const MEL_FLOOR = 1e-10;

/** Where the model is kept in the state folder `stateDir`. */
export const turnModelPath = (stateDir: string): string => join(stateDir, "voice", "models", TURN_MODEL.file);

/** Whether `bytes` are the model `pin` names, by its SHA-256: the shipped model unless a test names another. */
export const isPinnedTurnModel = (bytes: Uint8Array, pin: Readonly<{ sha256: string }> = TURN_MODEL): boolean => createHash("sha256").update(bytes).digest("hex") === pin.sha256;

/** The model's reading of `samples` (16 kHz mono, -1 to 1): the probability that the person has finished their turn. */
export type TurnModel = (samples: Float32Array) => Promise<number>;

/** What {@link lazyFinishedTurn} needs: where the model is kept, how to download it, and where to say why it is not used. */
export type TurnModelDeps = Readonly<{ path: string; fetch: typeof fetch; log: (line: string) => void; load?: (path: string) => Promise<TurnModel>; pin?: Readonly<{ url: string; sha256: string }> }>;

/**
 * The listener's question "is this a finished turn?", answered by the model at the `path` of `deps`, downloaded there once and checked against its pin if it is
 * not there yet. The model is loaded at the first question, not at start, so a listener without it starts as quickly as one with it. When the model cannot be had
 * (no onnxruntime-node, no network, a download that is not the pinned model), the reason is logged once and every answer is null: the pause rules decide.
 */
export function lazyFinishedTurn(dependencies: TurnModelDeps): (samples: Int16Array) => Promise<boolean | null> {
  let model: Promise<TurnModel | null> | null = null;
  return async (samples) => {
    model ??= loadModel(dependencies);
    const loaded = await model;
    return loaded === null ? null : (await loaded(floatsOf(samples))) > FINISHED_OVER;
  };
}

/** The model `deps` names, downloaded first if it is not there; null, said once in its log, when it cannot be had. */
async function loadModel(dependencies: TurnModelDeps): Promise<TurnModel | null> {
  try {
    await ensureModel(dependencies);
    return await (dependencies.load ?? onnxTurnModel)(dependencies.path);
  } catch (error) {
    dependencies.log(`voice: the turn model is not used, so the pause rules decide when you have finished: ${Error.isError(error) ? error.message : String(error)}`);
    return null;
  }
}

/** Downloads the pinned model to the `path` of `deps` unless it is there already. THROWS when the download is not the pinned model, which is then not kept. */
async function ensureModel(dependencies: TurnModelDeps): Promise<void> {
  const pin = dependencies.pin ?? TURN_MODEL;
  if (existsSync(dependencies.path) && isPinnedTurnModel(readFileSync(dependencies.path), pin)) return;
  const bytes = new Uint8Array(await (await dependencies.fetch(pin.url)).arrayBuffer());
  if (!isPinnedTurnModel(bytes, pin)) throw new Error(`the download of ${pin.url} is not the pinned model, so it was not kept`);
  mkdirSync(dirname(dependencies.path), { recursive: true });
  writeFileSync(`${dependencies.path}.partial`, bytes);
  renameSync(`${dependencies.path}.partial`, dependencies.path);
}

/** The minimal onnxruntime-node surface this module uses. */
type Ort = {
  InferenceSession: { create: (path: string, options: object) => Promise<{ run: (feeds: Record<string, unknown>) => Promise<Record<string, { data: ArrayLike<number> }>> }> };
  Tensor: new (type: string, data: Float32Array, dims: readonly number[]) => unknown;
};

/** The model at `path`, run by onnxruntime-node on one thread. THROWS a refusal when onnxruntime-node is not installed, or the model cannot be loaded. */
export async function onnxTurnModel(path: string): Promise<TurnModel> {
  const ort = runtime();
  const session = await ort.InferenceSession.create(path, { executionMode: "sequential", interOpNumThreads: 1, intraOpNumThreads: 1, graphOptimizationLevel: "all" });
  return async (samples) => {
    const input = new ort.Tensor("float32", whisperFeatures(samples), [1, MELS, FRAMES]);
    const output = await session.run({ input_features: input });
    return Number(Object.values(output)[0].data[0]);
  };
}

/** onnxruntime-node, or a refusal when it is not installed. */
function runtime(): Ort {
  try {
    return createRequire(import.meta.url)("onnxruntime-node") as Ort;
  } catch (error) {
    throw Object.assign(new Error("voice: messaging.turnModel needs onnxruntime-node, an optional dependency that is not installed here", { cause: error }), { refusal: true });
  }
}

/** The 16-bit `samples` as floats from -1 to 1. */
function floatsOf(samples: Int16Array): Float32Array {
  return Float32Array.from(samples, (sample) => sample / 32_768);
}

/**
 * Whisper's log-mel features of `samples`, as the model takes them, row by row (80 mel bands of 800 frames): the last 8 seconds, normalised to zero mean and
 * unit variance, padded with silence at the end, framed with a 400-sample Hann window every 160 samples (reflect-padded at both ends), then log10 of the mel
 * energies, floored 8 below the loudest, and scaled as Whisper does.
 */
export function whisperFeatures(samples: Float32Array): Float32Array {
  const padded = reflectPadded(normalisedLast(samples));
  const columns = Array.from({ length: FRAMES }, (_, frame) => melColumn(powerSpectrum(padded, frame * HOP)));
  const loudest = columns.reduce((most, column) => column.reduce((top, value) => Math.max(top, value), most), -Infinity);
  return Float32Array.from({ length: MELS * FRAMES }, (_, at) => (Math.max(columns[at % FRAMES][Math.floor(at / FRAMES)], loudest - 8) + 4) / 4);
}

/** The last {@link SAMPLES} of `samples`, normalised over what was said, then padded with zeros at the end. */
function normalisedLast(samples: Float32Array): Float64Array {
  const kept = samples.subarray(Math.max(0, samples.length - SAMPLES));
  const mean = kept.reduce((sum, value) => sum + value, 0) / Math.max(1, kept.length);
  const variance = kept.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, kept.length);
  const scale = 1 / Math.sqrt(variance + 1e-7);
  return Float64Array.from({ length: SAMPLES }, (_, at) => (at < kept.length ? (kept[at] - mean) * scale : 0));
}

/** `signal` with half a window reflected onto each end, as a centred short-time transform frames it. */
function reflectPadded(signal: Float64Array): Float64Array {
  const half = N_FFT / 2;
  const last = signal.length - 1;
  return Float64Array.from({ length: signal.length + N_FFT }, (_, at) => {
    const index = at - half;
    if (index < 0) return signal[-index];
    return index > last ? signal[2 * last - index] : signal[index];
  });
}

/** The power of each frequency bin of the windowed frame of `signal` that starts at `start`. */
function powerSpectrum(signal: Float64Array, start: number): Float64Array {
  const frame = Float64Array.from({ length: N_FFT }, (_, index) => signal[start + index] * WINDOW[index]);
  return Float64Array.from({ length: BINS }, (_, bin) => binPower(frame, bin * N_FFT));
}

/** The power of one bin of `frame`, whose cosine and sine rows start at `row`. */
function binPower(frame: Float64Array, row: number): number {
  let [real, imaginary] = [0, 0];
  for (let index = 0; index < N_FFT; index += 1) {
    real += frame[index] * COS[row + index];
    imaginary -= frame[index] * SIN[row + index];
  }
  return real * real + imaginary * imaginary;
}

/** The log10 mel energies of the frame whose bin powers are `power`. */
function melColumn(power: Float64Array): Float64Array {
  return Float64Array.from({ length: MELS }, (_, mel) => Math.log10(Math.max(MEL_FLOOR, melEnergy(power, mel))));
}

/** The energy of `power` in the mel band `mel`. */
function melEnergy(power: Float64Array, mel: number): number {
  let energy = 0;
  for (let bin = 0; bin < BINS; bin += 1) energy += FILTERS[mel * BINS + bin] * power[bin];
  return energy;
}

/** Whisper's 80 triangular mel filters over 0 to 8 kHz, Slaney-normalised, row by row over the {@link BINS} frequency bins. */
function melFilters(): Float64Array {
  const top = hzToMel(RATE / 2);
  const edges = Array.from({ length: MELS + 2 }, (_, at) => melToHz((top * at) / (MELS + 1)));
  return Float64Array.from({ length: MELS * BINS }, (_, at) => {
    const [mel, bin] = [Math.floor(at / BINS), at % BINS];
    return (2 / (edges[mel + 2] - edges[mel])) * triangle((bin * RATE) / N_FFT, edges.slice(mel, mel + 3));
  });
}

/** `hz` on the Slaney mel scale: linear to 1 kHz, logarithmic above. */
function hzToMel(hz: number): number {
  return hz < 1000 ? (3 * hz) / 200 : 15 + Math.log(hz / 1000) / (Math.log(6.4) / 27);
}

/** The frequency of `mel`, the inverse of {@link hzToMel}. */
function melToHz(mel: number): number {
  return mel < 15 ? (200 * mel) / 3 : 1000 * Math.exp((Math.log(6.4) / 27) * (mel - 15));
}

/** The height at `hz` of the triangle whose edges are `low`, `peak` and `high`. */
function triangle(hz: number, [low, peak, high]: readonly number[]): number {
  return Math.max(0, Math.min((hz - low) / (peak - low), (high - hz) / (high - peak)));
}

const WINDOW = Float64Array.from({ length: N_FFT }, (_, index) => 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / N_FFT));
const COS = Float64Array.from({ length: BINS * N_FFT }, (_, at) => Math.cos((2 * Math.PI * Math.floor(at / N_FFT) * (at % N_FFT)) / N_FFT));
const SIN = Float64Array.from({ length: BINS * N_FFT }, (_, at) => Math.sin((2 * Math.PI * Math.floor(at / N_FFT) * (at % N_FFT)) / N_FFT));
const FILTERS = melFilters();
