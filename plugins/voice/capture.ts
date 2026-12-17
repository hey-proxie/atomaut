// @ts-check
/**
 * module: the microphone, as frames of PCM read from an ffmpeg child (HEY-70), or from the voice helper's socket (HEY-72)
 *
 * The audio goes from the child's standard output, or the helper's socket, to memory and nowhere else. An ffmpeg that exits is started again; one that is not installed cannot be
 * mended by waiting, so it is a refusal (`refusal: true`, which is how the messaging contract says so). A helper that closes its stream is started again the same way, and one that is not built
 * or speaks another protocol is a refusal too.
 *
 * A MICROPHONE MACOS HAS NOT GRANTED DOES NOT FAIL: avfoundation then records exact zeros (HEY-71). So `SILENT_FRAMES` frames of nothing but zeros (3 s) are
 * a missing grant, or a device that sends no sound (a Continuity iPhone microphone), said once on the log and to `onSilence`; the run is ended and a new one is started after `SILENT_RETRY_MS`, so a grant given in System Settings
 * is picked up with no restart, and the service is never restarted in a loop. A real microphone has a noise floor, so a frame with any sample is hearing:
 * `onHearing` is told once per change, not per frame.
 */
import { Readable } from "node:stream";

import type { HelperClient } from "./helper-client.ts";
import { FRAME_SAMPLES, SAMPLE_RATE } from "./levels.ts";
import { reasonOf } from "./reason.ts";
import { type Child, exitOf, killOnAbort, type Processes, type Sleep } from "./seams.ts";

const BYTES_PER_SAMPLE = 2;
const FRAME_BYTES = FRAME_SAMPLES * BYTES_PER_SAMPLE;
export const RESTART_AFTER_MS = 1000;
/**
 * How long the voice helper may send nothing at all before the run is ended and its stream asked for again. Silence from the microphone still arrives as frames; none at all means the helper's
 * engine stopped under an open stream (seen 2026-12-17: connected, 0% CPU, and the listener deaf until the helper was killed).
 */
export const HELPER_STALL_MS = 3000;
/** Frames of 30 ms that must all be exact zeros to be digital silence: 3 s. */
export const SILENT_FRAMES = 100;
/** How long after digital silence the microphone is opened again. */
export const SILENT_RETRY_MS = 30_000;
/** The other cause of zeros, which a grant does not mend: said by the log and by doctor's rows. */
/** Why a granted helper may hear zeros, and the fix: it records from the system's default input, which `inputDevice` does not change. */
export const HELPER_NO_SOUND = "that input sends no sound (a Continuity iPhone microphone does): the helper records from the system's default input, so choose the Mac's own in System Settings › Sound › Input";

export const NO_SOUND_DEVICE = "that device sends no sound (a Continuity iPhone microphone does): set inputDevice to the Mac's own, `agent-org plugin config voice inputDevice=default`";
/** A long rest is slept in pieces of this length, so that a stop does not wait on the whole of it: a timer outlives the signal, and launchd kills a process that is slow to end. */
const REST_PIECE_MS = 1000;

/** The arguments that record from `device` as 16-bit mono PCM on standard output, until it is stopped or for as long as `limit` says. */
export const captureArgs = (device: string, limit: readonly string[] = []): string[] => [
  "-hide_banner", "-loglevel", "error", "-f", "avfoundation", "-i", `:${device}`, ...limit, "-ar", String(SAMPLE_RATE), "-ac", "1", "-f", "s16le", "-",
];

/** What the capture asks of the voice helper: its microphone, and, when it can, what it says of its grant and its input. */
export type CaptureHelper = Pick<HelperClient, "capture"> & Partial<Pick<HelperClient, "running">>;

export type Capture = Readonly<{
  device: string; processes: Processes; sleep: Sleep; log: (line: string) => void; signal?: AbortSignal;
  /** The program macOS gives the microphone to, as the log names it when the microphone gives silence. */
  binary?: string;
  /** The voice helper that records instead of ffmpeg, when the project's `capture` is `"helper"`. */
  helper?: CaptureHelper;
  /** Told when the microphone turns to digital silence, and when it hears again after that or for the first time. */
  onSilence?: () => void;
  onHearing?: () => void;
  /** How long the helper may send nothing before its stream is asked for again: {@link HELPER_STALL_MS} unless a test says otherwise. */
  stallMs?: number;
}>;

/** How a run of ffmpeg ended: in words, and whether it was ended for digital silence. */
type Ended = Readonly<{ text: string; silent: boolean }>;

/** One run of whatever records: its chunks of PCM, how it ended once they stop, and the release that ends it. */
type Recorder = Readonly<{ chunks: AsyncIterable<Buffer>; ending: () => Promise<string>; release: () => void }>;

/** Frames of 30 ms from the microphone of `capture` until its signal aborts. THROWS a refusal when there is no ffmpeg, or the voice helper is not built or speaks another protocol. */
export async function* captureFrames(capture: Capture): AsyncGenerator<Int16Array> {
  const microphone = new Microphone(capture);
  while (!isAborted(capture.signal)) yield* runThenRest(capture, microphone);
}

/** What the microphone of a `capture` has done, so that each change is told once: a run that gives silence again after silence says nothing new. */
class Microphone {
  readonly #capture: Capture;
  #state: "silent" | "hearing" | null = null;
  #zeroFrames = 0;

  constructor(capture: Capture) {
    this.#capture = capture;
  }

  /** A new run of ffmpeg begins: the frames of the one before do not count towards this one's silence. */
  startRun(): void {
    this.#zeroFrames = 0;
  }

  /** Listens to `frame`: `silent` when it is the `SILENT_FRAMES`th of nothing but zeros in this run, which is said; any other frame is hearing, told unless it already is. */
  hear(frame: Int16Array): "silent" | "go-on" {
    this.#zeroFrames = frame.every((sample) => sample === 0) ? this.#zeroFrames + 1 : 0;
    if (this.#zeroFrames === 0) this.#hear();
    if (this.#zeroFrames < SILENT_FRAMES) return "go-on";
    this.#say();
    return "silent";
  }

  #hear(): void {
    if (this.#state === "hearing") return;
    this.#state = "hearing";
    this.#capture.onHearing?.();
  }

  #say(): void {
    if (this.#state === "silent") return;
    this.#state = "silent";
    const { helper } = this.#capture;
    if (helper === undefined) this.#capture.log(silenceLine(this.#capture));
    else void helperSilenceLine(this.#capture, helper).then((line) => this.#capture.log(line));
    this.#capture.onSilence?.();
  }
}

/** What the log says of digital silence from ffmpeg in `capture`. It names its device, since a device that sends no sound (a Continuity iPhone microphone) gives the same zeros as a missing grant. */
function silenceLine(capture: Capture): string {
  return `voice: the microphone input :${capture.device} gives digital silence: ${grantLine(capture)}, or ${NO_SOUND_DEVICE}`;
}

const grantLine = (capture: Capture): string => `macOS has not granted the microphone to ${capture.binary ?? "the program that runs the listener"}`;

/**
 * What the log says of digital silence from the voice `helper` of `capture`. **A HELPER MACOS HAS GRANTED IS NOT BLAMED FOR ITS GRANT:** it says so in `status`, and then the zeros are the input it recorded
 * from (seen live: granted, and zeros, on a Mac whose first input is a Continuity iPhone microphone), so the line names that input and the setting. A helper that cannot say is blamed as before.
 */
async function helperSilenceLine(capture: Capture, helper: CaptureHelper): Promise<string> {
  const status = await helper.running?.().catch(() => null) ?? null;
  if (status?.microphone !== "granted") return `voice: the microphone gives digital silence: ${grantLine(capture)}`;
  return `voice: the voice helper's input ${status.input ?? "(the system's default input)"} gives digital silence, though macOS has granted it the microphone: ${HELPER_NO_SOUND}`;
}

const isAborted = (signal: AbortSignal | undefined): boolean => signal?.aborted === true;

/** One run of the recorder for `capture`, watched by its `microphone`, and the pause before the next one. */
async function* runThenRest(capture: Capture, microphone: Microphone): AsyncGenerator<Int16Array> {
  const ended = yield* oneRun(capture, microphone);
  if (!isAborted(capture.signal)) await restAfter(ended, capture);
}

/** Waits before `capture` starts its recorder again, saying first how it `ended` unless that was digital silence, which was said when it began. */
async function restAfter(ended: Ended, capture: Capture): Promise<void> {
  if (ended.silent) return restFor(SILENT_RETRY_MS, capture);
  capture.log(`voice: ${ended.text}; starting it again in ${RESTART_AFTER_MS / 1000} s`);
  await restFor(RESTART_AFTER_MS, capture);
}

/** Sleeps `ms`, in pieces, and stops at once when the signal of `capture` aborts. */
async function restFor(ms: number, capture: Capture): Promise<void> {
  for (let rested = 0; rested < ms && !isAborted(capture.signal); rested += REST_PIECE_MS) await capture.sleep(Math.min(REST_PIECE_MS, ms - rested));
}

/** The frames of one run of the recorder for `capture`, which `microphone` ends for digital silence; returns how it ended. */
async function* oneRun(capture: Capture, microphone: Microphone): AsyncGenerator<Int16Array, Ended> {
  const recorder = capture.helper === undefined ? ffmpegRecorder(capture) : helperRecorder(capture.helper, { signal: capture.signal, stallMs: capture.stallMs ?? HELPER_STALL_MS });
  try {
    const isSilent = yield* framesUntilSilent(recorder.chunks, microphone);
    return isSilent ? { text: "the microphone gives digital silence", silent: true } : { text: await recorder.ending(), silent: false };
  } finally {
    recorder.release();
  }
}

/** The frames of `chunks` that `microphone` hears as sound or as silence too short to be a missing grant; returns whether the run ended for silence. */
async function* framesUntilSilent(chunks: AsyncIterable<Buffer>, microphone: Microphone): AsyncGenerator<Int16Array, boolean> {
  microphone.startRun();
  for await (const frame of framesFrom(chunks)) {
    if (microphone.hear(frame) === "silent") return true;
    yield frame;
  }
  return false;
}

/** Starts ffmpeg on the device of `capture`, to be killed when its signal aborts. */
function ffmpegRecorder(capture: Capture): Recorder {
  const child = capture.processes.spawn("ffmpeg", captureArgs(capture.device), { stdio: ["ignore", "pipe", "pipe"] });
  const exit = exitTextOf(child);
  const lastSaid = lastLineOf(child.stderr);
  const ending = async () => [await exit, lastSaid()].filter((part) => part !== "").join(": ");
  return { chunks: child.stdout ?? Readable.from([]), ending, release: killOnAbort(child, capture.signal) };
}

/** Records from the voice `helper`, until `signal` aborts, the run is released, or the helper sends nothing for `stallMs`. */
function helperRecorder(helper: CaptureHelper, { signal, stallMs }: Readonly<{ signal: AbortSignal | undefined; stallMs: number }>): Recorder {
  const released = new AbortController();
  let ended = "the voice helper stopped sending audio";
  const cut = signal === undefined ? released.signal : AbortSignal.any([signal, released.signal]);
  const stalled = () => { ended = `the voice helper sent no audio for ${stallMs / 1000} s`; released.abort(); };
  return { chunks: untilStalled(recordedBy(helper, cut, (why) => { ended = why; }), stallMs, stalled), ending: () => Promise.resolve(ended), release: () => { released.abort(); } };
}

/** The chunks of `chunks` until one takes longer than `stallMs` to come: then `stalled` is told, which ends the stream under them, and nothing more is read. */
async function* untilStalled(chunks: AsyncIterable<Buffer>, stallMs: number, stalled: () => void): AsyncGenerator<Buffer> {
  const iterator = chunks[Symbol.asyncIterator]();
  let next = await nextWithin(iterator, stallMs);
  while (next !== null && next.done !== true) {
    yield next.value;
    next = await nextWithin(iterator, stallMs);
  }
  if (next === null) stalled();
}

/** The next result of `iterator`, or null when it has not come within `ms`. */
async function nextWithin(iterator: AsyncIterator<Buffer>, ms: number): Promise<IteratorResult<Buffer> | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms); });
  try {
    return await Promise.race([iterator.next(), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** The chunks of the voice `helper` until `cut` aborts. A helper that cannot be reached ends them, and `ended` is told why; one that refuses (`refusal: true`: not built, another protocol) is thrown. */
async function* recordedBy(helper: CaptureHelper, cut: AbortSignal, ended: (why: string) => void): AsyncGenerator<Buffer> {
  try {
    yield* helper.capture(cut);
  } catch (error) {
    if ((error as { refusal?: boolean }).refusal === true) throw error;
    ended(`the voice helper could not record: ${reasonOf(error)}`);
  }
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

/** The `chunks` of a recorder cut into frames, however they arrive. */
async function* framesFrom(chunks: AsyncIterable<Buffer>): AsyncGenerator<Int16Array> {
  let pending: Buffer = Buffer.alloc(0);
  for await (const chunk of chunks) {
    pending = yield* wholeFrames(Buffer.concat([pending, chunk]));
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
