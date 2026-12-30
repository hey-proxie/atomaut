import { isFinishedSentence } from "../../intent.ts";
import type { ListenerPorts, PausedFor, SofarUtterance } from "../listen.types.ts";
import { isSameReading, TurnAsk } from "../turn-ask.ts";
import type { Segment } from "../utterance.types.ts";
import type { Vad } from "../vad.ts";
import { isPastAsleepCap } from "./limits.ts";
import type { HeardEnd, IsAwake, QuickEndParts } from "./quick-end.types.ts";

/** Ends a turn before the full pause, when what was said so far reads or sounds finished, and keeps the transcript it made. */
export class QuickEnd {
  readonly #ports: ListenerPorts;
  readonly #vad: Vad;
  readonly #signal: AbortSignal | undefined;
  readonly #isAwake: IsAwake;
  readonly #heard: HeardEnd;
  /** Whether what was said so far is being transcribed to see if the turn is over, and the reading it was asked for, so one pause is asked about once. */
  #checking = false;
  #checked: object | null = null;
  /** The transcript the quick end made of the reading `#checked`, kept so the utterance is not transcribed again when its full pause ends it unchanged. */
  #checkedText: string | null = null;
  readonly #turnAsk: TurnAsk | null;

  constructor({ ports, vad, signal, isAwake, heard }: QuickEndParts) {
    this.#ports = ports;
    this.#vad = vad;
    this.#signal = signal;
    this.#isAwake = isAwake;
    this.#heard = heard;
    this.#turnAsk = ports.finishedTurn === undefined ? null : new TurnAsk(ports.finishedTurn);
  }

  /**
   * After `quickEndMs` of silence, transcribes what was said so far, and ends the turn at once if it reads as finished ({@link isFinishedSentence}), so a finished sentence is answered after a short pause
   * and a trailing-off one still waits the full `endSilenceMs`. The transcript is kept, so the utterance is not transcribed twice. One that was spoken into again meanwhile is left alone ({@link Vad.finishIf}).
   * Not over a playing reply, where only a stop can be heard.
   */
  endIfFinished(): void {
    const sofar = this.#vad.sofar;
    if (sofar === null || sofar.segment === null || !this.#mayHear(sofar.segment)) return;
    this.#turnAsk?.ask({ ...sofar, segment: sofar.segment }, (mark) => this.#finishHeard(mark));
    if (this.#turnAsk?.decides(sofar.mark) !== true) this.#quickEnd({ ...sofar, segment: sofar.segment });
  }

  /** The quick end of the transcript: what was said so far (`sofar`) is transcribed, and the turn ends if it reads as finished. */
  #quickEnd(sofar: SofarUtterance): void {
    if (this.#checking || !this.#pausedLongEnough(sofar) || isSameReading(this.#checked, sofar.mark)) return;
    this.#checking = true;
    this.#checked = sofar.mark;
    this.#checkedText = null;
    void this.#ports.transcribe(sofar.segment.samples, this.#signal)
      .then((text) => this.#finishIfFinished(sofar.mark, text))
      .catch(() => undefined)
      .finally(() => { this.#checking = false; });
  }

  /** The quick end's transcript of the reading `mark`, when it made one of that very reading. */
  transcriptOf(mark: object | null): string | undefined {
    return mark !== null && isSameReading(this.#checked, mark) && this.#checkedText !== null ? this.#checkedText : undefined;
  }

  /** Whether the pause at the end of `sofar` has lasted `quickEndMs`, when the quick end is on. */
  #pausedLongEnough(sofar: PausedFor): boolean {
    const quick = this.#ports.settings.quickEndMs ?? 0;
    return quick > 0 && sofar.silentMs >= quick;
  }

  /** Whether `segment` is one this listener transcribes now: not one begun over a playing reply, and asleep not one past `ASLEEP_MAX_UTTERANCE_MS`. */
  #mayHear(segment: Segment): boolean {
    return !segment.overPlayback && (this.#isAwake() || !isPastAsleepCap(segment.voicedMs));
  }

  #finishIfFinished(mark: object, text: string | null): void {
    if (isSameReading(this.#checked, mark)) this.#checkedText = text;
    if (text !== null && isFinishedSentence(text)) this.#finishHeard(mark, text);
  }

  /** Ends the utterance of the reading `mark`, if nothing was said into it since, and hears it, with its `text` when it was transcribed already. */
  #finishHeard(mark: object, text?: string): void {
    const segment = this.#vad.finishIf(mark);
    if (segment !== null) this.#heard(segment, text);
  }
}
