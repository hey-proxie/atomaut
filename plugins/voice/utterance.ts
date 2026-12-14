// @ts-check
/**
 * module: one utterance while it is being heard, and the segment it makes (HEY-70)
 */
import { FRAME_MS, framesIn, levelDb, VAD } from "./levels.ts";

/** One utterance: its audio (pre-roll and trailing silence included), how long somebody spoke in it, and whether it began over a playing reply. */
export type Segment = Readonly<{ samples: Int16Array; voicedMs: number; overPlayback: boolean }>;

/** An utterance in progress. It starts with the pre-roll, and `#voicedUntil` is one past the last frame loud enough to be speech. */
export class Utterance {
  readonly #frames: Int16Array[];
  readonly #voicedFrom: number;
  readonly #overPlayback: boolean;
  #voicedUntil: number;
  #silent = 0;

  constructor(frames: Int16Array[], about: Readonly<{ overPlayback: boolean }>) {
    this.#frames = frames;
    this.#voicedFrom = frames.length - VAD.startFrames;
    this.#voicedUntil = frames.length;
    this.#overPlayback = about.overPlayback;
  }

  /** Takes `frame`, which is silence below `silentBelowDb`. */
  add(frame: Int16Array, silentBelowDb: number): void {
    this.#frames.push(frame);
    const isSilent = levelDb(frame) < silentBelowDb;
    this.#silent = isSilent ? this.#silent + 1 : 0;
    if (!isSilent) this.#voicedUntil = this.#frames.length;
  }

  get isOver(): boolean {
    return this.#silent >= framesIn(VAD.endSilenceMs) || this.#frames.length >= framesIn(VAD.maxMs);
  }

  /** The segment, or null when what was voiced is too short or too quiet. */
  segment(): Segment | null {
    const voiced = this.#frames.slice(this.#voicedFrom, this.#voicedUntil);
    const voicedMs = voiced.length * FRAME_MS;
    if (voicedMs < VAD.minVoicedMs || levelDb(joined(voiced)) < VAD.gateDb) return null;
    return { samples: joined(this.#frames), voicedMs, overPlayback: this.#overPlayback };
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
