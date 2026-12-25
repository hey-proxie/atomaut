// @ts-check
/**
 * module: an energy VAD with hysteresis and pre-roll, which cuts the microphone's frames into utterances (HEY-70)
 *
 * Audio stays in memory: a segment is the samples of one utterance, and it is dropped here when it is too short or too quiet to be worth transcribing.
 */
import { framesIn, levelDatabase, VAD } from "./levels.ts";
import { type Segment, Utterance } from "./utterance.ts";

export class Vad {
  #recent: Int16Array[] = [];
  #loud = 0;
  #heard: Utterance | null = null;

  /** Takes the next `frame`; returns the utterance it ended, or null. `overPlayback` raises both thresholds; `endSilenceMs` is the silence that ends an utterance this frame begins. */
  push(frame: Int16Array, { overPlayback = false, endSilenceMs = VAD.endSilenceMs }: Readonly<{ overPlayback?: boolean; endSilenceMs?: number }> = {}): Segment | null {
    const raise = overPlayback ? VAD.raisedDb : 0;
    if (this.#heard !== null) return this.#listenForEnd(this.#heard, frame, VAD.endDb + raise);
    this.#listenForStart(frame, VAD.startDb + raise);
    if (this.#loud >= VAD.startFrames) this.#begin({ overPlayback, endSilenceMs });
    return null;
  }

  /**
   * The utterance being heard, so far: its segment, how long it has been silent at its end, and a `mark` that {@link finishIf} checks, so an utterance that was spoken into again, or ended, since this
   * reading is not ended on its strength. Null when none is being heard.
   */
  get sofar(): Readonly<{ segment: Segment | null; silentMs: number; mark: object }> | null {
    const heard = this.#heard;
    return heard === null ? null : { segment: heard.segment(), silentMs: heard.silentMs, mark: { heard, voicedMs: heard.voicedMs } };
  }

  /** Ends the utterance being heard now and returns its segment, if it is still the one `mark` read and nobody has spoken into it since; null when it is not. */
  finishIf(mark: object): Segment | null {
    const read = mark as { heard: unknown; voicedMs: number };
    const heard = this.#heard;
    if (heard === null || heard !== read.heard || heard.voicedMs !== read.voicedMs) return null;
    heard.finish();
    this.reset();
    return heard.segment();
  }

  /** Whether an utterance is being heard. */
  get active(): boolean {
    return this.#heard !== null;
  }

  /** How long the utterance being heard has been voiced, and whether it began over a playing reply; null when none is being heard. */
  get heard(): Readonly<{ voicedMs: number; overPlayback: boolean }> | null {
    return this.#heard === null ? null : { voicedMs: this.#heard.voicedMs, overPlayback: this.#heard.overPlayback };
  }

  #begin(about: Readonly<{ overPlayback: boolean; endSilenceMs: number }>): void {
    const frames = this.#recent;
    this.reset();
    this.#heard = new Utterance(frames, about);
  }

  /** Forgets everything heard so far. */
  reset(): void {
    this.#recent = [];
    this.#loud = 0;
    this.#heard = null;
  }

  /** Counts the frames in a row that reach `loudFromDb`, keeping the pre-roll before `frame`. */
  #listenForStart(frame: Int16Array, loudFromDatabase: number): void {
    this.#loud = levelDatabase(frame) >= loudFromDatabase ? this.#loud + 1 : 0;
    this.#recent.push(frame);
    if (this.#recent.length > framesIn(VAD.preRollMs) + VAD.startFrames) this.#recent.shift();
  }

  /** Adds `frame` to `utterance`, silence below `silentBelowDb`; returns the segment once the silence or the cap ends it. */
  #listenForEnd(utterance: Utterance, frame: Int16Array, silentBelowDatabase: number): Segment | null {
    utterance.add(frame, silentBelowDatabase);
    if (!utterance.isOver) return null;
    this.reset();
    return utterance.segment();
  }
}
