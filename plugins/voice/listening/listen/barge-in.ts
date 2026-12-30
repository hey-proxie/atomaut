import type { LogSink } from "../../index.types.ts";
import type { Lane } from "../../queue/lane.ts";
import type { ListenerPorts } from "../listen.types.ts";
import type { Vad } from "../vad.ts";
import type { HeardUtterance } from "../vad.types.ts";
import type { BargeInParts } from "./barge-in.types.ts";
import { isEnrolled } from "./enrolled-voice.ts";
import { BARGE_IN_MS, VERIFIED_BARGE_IN_MS } from "./limits.ts";
import { wholeDatabase } from "./log-figures.ts";

/** Whether the utterance being heard cut the speech, and when it does. */
export class BargeIn {
  readonly #ports: ListenerPorts;
  readonly #vad: Vad;
  readonly #cuts: Lane;
  readonly #log: LogSink;
  /** Whether the utterance being heard was talked over a playing sound for `BARGE_IN_MS`, which cut it: then it is heard as any utterance is. */
  #hasBargedIn = false;
  /** Whether the utterance being heard cut a reply that was still playing, and not one that had already ended. */
  #hasCutReply = false;
  /**
   * How long the utterance being heard over a sound must be voiced before it is next checked against the voiceprint: each check that finds another
   * voice moves it on by {@link VERIFIED_BARGE_IN_MS}, so the person is checked again on more of their voice and not refused for good on the first
   * 700 ms, which their own reply's leftover echo can drag under the threshold (2026-12-17: talking over replies scored 0.1 to 0.2, and never cut them).
   */
  #nextBargeInCheckMs = 0;

  constructor({ ports, vad, cuts, log }: BargeInParts) {
    this.#ports = ports;
    this.#vad = vad;
    this.#cuts = cuts;
    this.#log = log;
  }

  /** Whether the utterance being heard cut the speech. */
  get hasCut(): boolean {
    return this.#hasBargedIn;
  }

  /** Whether it cut a reply that was still playing. */
  get hasCutReply(): boolean {
    return this.#hasCutReply;
  }

  /** Forgets the cut, for audio that is dropped unheard. The next check against the voiceprint is left where it was. */
  forget(): void {
    this.#hasBargedIn = false;
    this.#hasCutReply = false;
  }

  /** Clears what the utterance last heard over a sound left: its cut, and when its voiceprint is next checked. */
  end(): void {
    this.#hasBargedIn = false;
    this.#hasCutReply = false;
    this.#nextBargeInCheckMs = 0;
  }

  /** Cuts the speech once an utterance that began over a playing sound has been voiced for `BARGE_IN_MS`. A sound that already ended is not cut, but the person is still heard. */
  cutWhenTalkedOver(): void {
    const heard = this.#vad.heard;
    if (heard === null || !this.#isBargeInDue(heard)) return;
    if (isEnrolled(this.#ports, this.#vad.sofar?.segment ?? null)) this.#bargeIn();
    else this.#nextBargeInCheckMs = heard.voicedMs + VERIFIED_BARGE_IN_MS;
  }

  /** Whether `heard`, the utterance being heard, is due a cut: it began over a playing sound and is voiced long enough, and is not cut already, with the helper's echo cancellation. */
  #isBargeInDue(heard: HeardUtterance): boolean {
    if (this.#hasBargedIn || !this.#canBargeIn()) return false;
    return heard.overPlayback && heard.voicedMs >= Math.max(this.#bargeInMs(), this.#nextBargeInCheckMs);
  }

  /** How long talking over a sound must be voiced to cut it: longer with a voiceprint on, which needs that much to tell the voice. */
  #bargeInMs(): number {
    return this.#ports.isEnrolledVoice === undefined ? BARGE_IN_MS : VERIFIED_BARGE_IN_MS;
  }

  /** Whether the project's microphone can tell the person from the sound: the voice helper's capture, with echo cancellation, in full duplex. */
  #canBargeIn(): boolean {
    const { capture, duplex } = this.#ports.settings;
    return capture === "helper" && duplex === "full";
  }

  #bargeIn(): void {
    this.#hasBargedIn = true;
    this.#hasCutReply = this.#ports.queue.isBusy();
    if (!this.#hasCutReply) return;
    this.#cuts.add("cutting the speech", () => this.#ports.interrupt());
    this.#logCut();
  }

  /** Says that talk over a playing sound cut it, with how long it was voiced and how loud, so a sound that is not the person's can be told from their voice. No words are logged. */
  #logCut(): void {
    const segment = this.#vad.sofar?.segment ?? null;
    if (segment !== null) this.#log(`voice: talk over a playing sound for ${segment.voicedMs} ms cut it (${wholeDatabase(segment.level)} dBFS)`);
  }
}
