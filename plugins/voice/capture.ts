// @ts-check
/**
 * module: the microphone, as frames of PCM read from an ffmpeg child (HEY-70)
 *
 * The audio goes from the child's standard output to memory and nowhere else. An ffmpeg that exits is started again; one that is not installed cannot be
 * mended by waiting, so it is a refusal (`refusal: true`, which is how the messaging contract says so).
 */
import { type Child, exitOf, killOnAbort, type Processes, type Sleep } from "./seams.ts";
import { FRAME_SAMPLES, SAMPLE_RATE } from "./levels.ts";

const BYTES_PER_SAMPLE = 2;
const FRAME_BYTES = FRAME_SAMPLES * BYTES_PER_SAMPLE;
export const RESTART_AFTER_MS = 1000;

/** The arguments that record from `device` as 16-bit mono PCM on standard output, until it is stopped or for as long as `limit` says. */
export const captureArgs = (device: string, limit: readonly string[] = []): string[] => [
  "-hide_banner", "-loglevel", "error", "-f", "avfoundation", "-i", `:${device}`, ...limit, "-ar", String(SAMPLE_RATE), "-ac", "1", "-f", "s16le", "-",
];

export type Capture = Readonly<{ device: string; processes: Processes; sleep: Sleep; log: (line: string) => void; signal?: AbortSignal }>;

/** Frames of 30 ms from the microphone of `capture` until its signal aborts. THROWS a refusal when there is no ffmpeg. */
export async function* captureFrames(capture: Capture): AsyncGenerator<Int16Array> {
  while (!isAborted(capture.signal)) yield* runThenRest(capture);
}

const isAborted = (signal: AbortSignal | undefined): boolean => signal?.aborted === true;

/** One run of ffmpeg for `capture`, and the pause before the next one. */
async function* runThenRest(capture: Capture): AsyncGenerator<Int16Array> {
  const ended = yield* oneRun(capture);
  if (!isAborted(capture.signal)) await restAfter(ended, capture);
}

/** Says how ffmpeg `ended` and waits before `capture` starts it again. */
async function restAfter(ended: string, capture: Capture): Promise<void> {
  capture.log(`voice: ${ended}; starting it again in ${RESTART_AFTER_MS / 1000} s`);
  await capture.sleep(RESTART_AFTER_MS);
}

/** The frames of one run of ffmpeg for `capture`; returns how it ended. */
async function* oneRun(capture: Capture): AsyncGenerator<Int16Array, string> {
  const recorder = startRecorder(capture);
  try {
    yield* framesFrom(recorder.child);
    return await recorder.ending();
  } finally {
    recorder.release();
  }
}

/** Starts ffmpeg on the device of `capture`, to be killed when its signal aborts. */
function startRecorder(capture: Capture) {
  const child = capture.processes.spawn("ffmpeg", captureArgs(capture.device), { stdio: ["ignore", "pipe", "pipe"] });
  const exit = exitTextOf(child);
  const lastSaid = lastLineOf(child.stderr);
  const ending = async () => [await exit, lastSaid()].filter((part) => part !== "").join(": ");
  return { child, ending, release: killOnAbort(child, capture.signal) };
}

/** How `child` ended, in words. It is read once the frames stop, so its rejection is marked as handled until then. */
function exitTextOf(child: Child): Promise<string> {
  const exit = exitOf(child).then((status) => `ffmpeg exited with ${status}`, textOfFailureOrRefuse);
  exit.catch(() => undefined);
  return exit;
}

/** `error` from starting ffmpeg, in words; a missing ffmpeg is thrown as a refusal. */
function textOfFailureOrRefuse(error: unknown): string {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") return `ffmpeg could not run: ${String(error)}`;
  throw Object.assign(new Error("ffmpeg is not on PATH, so there is no microphone", { cause: error }), { refusal: true });
}

/** Reads `stream` as it comes; the returned function answers the last line it has said. */
function lastLineOf(stream: Child["stderr"]): () => string {
  let said = "";
  stream?.on("data", (chunk: Buffer) => { said = chunk.toString("utf8").trim().split("\n").at(-1) ?? said; });
  return () => said;
}

/** The output of `child` cut into frames, however it arrives. */
async function* framesFrom(child: Child): AsyncGenerator<Int16Array> {
  let pending: Buffer = Buffer.alloc(0);
  for await (const chunk of child.stdout ?? []) {
    pending = yield* wholeFrames(Buffer.concat([pending, chunk as Buffer]));
  }
}

/** Yields each whole frame of `bytes`; returns what is left over. */
function* wholeFrames(bytes: Buffer): Generator<Int16Array, Buffer> {
  let left = bytes;
  for (; left.length >= FRAME_BYTES; left = left.subarray(FRAME_BYTES)) yield frameOf(left);
  return left;
}

/** The first frame of `bytes` as samples. */
function frameOf(bytes: Buffer): Int16Array {
  return Int16Array.from({ length: FRAME_SAMPLES }, (_, at) => bytes.readInt16LE(at * BYTES_PER_SAMPLE));
}
