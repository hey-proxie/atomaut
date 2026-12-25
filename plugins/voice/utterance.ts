// @ts-check
/**
 * module: one utterance while it is being heard, and the segment it makes (HEY-70)
 */
import { FRAME_MS, framesIn, levelDatabase, VAD } from "./levels.ts";

/** One utterance: its audio (pre-roll and trailing silence included), how long somebody spoke in it, the mean level of that voiced part in dBFS, and whether it began over a playing reply. */
export type Segment = Readonly<{ samples: Int16Array; voicedMs: number; level: number; overPlayback: boolean }>;

/** An utterance in progress. It starts with the pre-roll, and `#voicedUntil` is one past the last frame loud enough to be speech. */
export class Utterance {
  readonly #frames: Int16Array[];
  readonly #voicedFrom: number;
  readonly #overPlayback: boolean;
  readonly #endSilenceMs: number;
  #voicedUntil: number;
  #silent = 0;
  #finished = false;

  /** An utterance that starts with `frames`, the pre-roll and the loud frames that began it; `about` says whether it began over a playing reply, and the silence that ends it. */
  constructor(frames: Int16Array[], about: Readonly<{ overPlayback: boolean; endSilenceMs: number }>) {
    this.#frames = frames;
    this.#voicedFrom = frames.length - VAD.startFrames;
    this.#voicedUntil = frames.length;
    this.#overPlayback = about.overPlayback;
    this.#endSilenceMs = about.endSilenceMs;
  }

  /** Takes `frame`, which is silence below `silentBelowDb`. */
  add(frame: Int16Array, silentBelowDatabase: number): void {
    this.#frames.push(frame);
    const isSilent = levelDatabase(frame) < silentBelowDatabase;
    this.#silent = isSilent ? this.#silent + 1 : 0;
    if (!isSilent) this.#voicedUntil = this.#frames.length;
  }

  /** How long somebody has spoken so far: from the first loud frame to the last one that was loud enough. */
  get voicedMs(): number {
    return (this.#voicedUntil - this.#voicedFrom) * FRAME_MS;
  }

  /** Whether it began over a playing reply. */
  get overPlayback(): boolean {
    return this.#overPlayback;
  }

  /** How long the silence at its end has lasted so far. */
  get silentMs(): number {
    return this.#silent * FRAME_MS;
  }

  get isOver(): boolean {
    return this.#finished || this.#silent >= framesIn(this.#endSilenceMs) || this.#frames.length >= framesIn(VAD.maxMs);
  }

  /** Ends it now, before its full pause: what was said reads as a finished turn. */
  finish(): void {
    this.#finished = true;
  }

  /** The segment, or null when what was voiced is too short or too quiet. */
  segment(): Segment | null {
    const voiced = this.#frames.slice(this.#voicedFrom, this.#voicedUntil);
    const { voicedMs } = this;
    const level = levelDatabase(joined(voiced));
    if (voicedMs < VAD.minVoicedMs || level < VAD.gateDb) return null;
    return { samples: joined(this.#frames), voicedMs, level, overPlayback: this.#overPlayback };
  }
}

function joined(frames: readonly Int16Array[]): Int16Array {
  const samples = new Int16Array(frames.reduce((total, frame) => total + frame.length, 0));
  let at = 0;
  for (const frame of frames) {
    samples.set(frame, at);
    at += frame.length;
  }
  return samples;
}
