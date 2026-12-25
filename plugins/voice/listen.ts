// @ts-check
/**
 * module: the voice provider's inbound loop: capture, VAD, segment, speech to text, intent, forward (HEY-70)
 *
 * ASLEEP, NOTHING IS KEPT: only an utterance up to `ASLEEP_MAX_UTTERANCE_MS` is transcribed, and only the wake phrase does anything. What else was said reaches no ledger, no log and no
 * queue. AWAKE, each utterance goes to `inbound.accept`, the door every message goes through, so it gets the ledger and the classifier.
 *
 * THE MICROPHONE IS NEVER BLOCKED. Frames are read while utterances are transcribed, in order, and forwarded, in order; a stop does not wait for a forward.
 * HALF DUPLEX drops every frame while a sound plays and just after, so the plugin never hears itself. FULL (headphones, or speakers with the voice helper, which cancels the echo) keeps listening at a raised
 * threshold, and what begins over a playing sound can only stop it. BARGE-IN (HEY-72; the voice helper's `capture` only): `BARGE_IN_MS` of voiced speech over a playing sound cuts the speech at once, without waiting for
 * the utterance to end, and the utterance is then handled as any other would be. It cuts the speech and not the liaison: no `stop` intent is sent unless the person said a stop phrase.
 */
import { TurnAsk, isSameReading, type FinishedTurn } from "./turn-ask.ts";
import type { FrontAnswer } from "./front.ts";
import type { InboundEvent, Intent, ListenOptions } from "../../src/messaging/providers/provider-contract.ts";
import { createIntentMatcher, type IntentMatcher, type Match, soundsFinished } from "./intent.ts";
import { Lane } from "./lane.ts";
import type { SpeechQueue } from "./queue.ts";
import type { Earcon } from "./send.ts";
import type { VoiceSettings } from "./settings.ts";
import { Sounds } from "./sounds.ts";
import type { Transcriber } from "./stt.ts";
import type { Segment } from "./utterance.ts";
import { Vad } from "./vad.ts";

/** Who the provider vouches is speaking: whoever is in the room. */
export const IDENTITY = Object.freeze({ from: "voice:room" });
/** How long after a sound ends the microphone still hears it. */
export const ECHO_TAIL_MS = 300;
/** A wake or stop phrase is short: a sleeping listener, and one hearing over a playing reply, transcribe nothing longer. */
export const SHORT_UTTERANCE_MS = 2500;
/**
 * The longest utterance a sleeping listener transcribes: "hey Claude" and a question said in one breath. It is transcribed on this machine only to see whether it starts with the wake phrase; what does not is
 * dropped as before, and reaches no ledger, no log and no queue. Longer speech asleep is not transcribed at all.
 */
export const ASLEEP_MAX_UTTERANCE_MS = 20_000;

/** Whether an utterance voiced for `voicedMs` is longer than a sleeping listener transcribes: up to {@link ASLEEP_MAX_UTTERANCE_MS} is heard, past it is not. */
export function isPastAsleepCap(voicedMs: number): boolean {
  return voicedMs > ASLEEP_MAX_UTTERANCE_MS;
}
/** Somebody who talks over a playing sound for this long, at the raised threshold, is not an echo or a cough: the sound is cut. */
export const BARGE_IN_MS = 300;
/** With a voiceprint on, talking over a sound cuts it only once this much is voiced and it is the enrolled voice: under about half a second, a voice cannot be told from another. */
export const VERIFIED_BARGE_IN_MS = 700;
const MS_PER_SECOND = 1000;
const MICROSECONDS_PER_MS = 1000;

/** What a frame answers when the listener ends at a quiet moment. */
const ENDING = "ending";

/** What was heard of an utterance and how it was heard: whether it cut a reply, how long it was voiced and how loud it was. Never its words. */
type Said = Readonly<{ overReply: boolean; voicedMs: number; level: number }>;

/** `ms` as the log says a length: seconds, to one decimal. */
const secondsOf = (ms: number): string => (ms / MS_PER_SECOND).toFixed(1);
/** `db` as the log says a level: whole dBFS. */
const wholeDatabase = (database: number): number => Math.round(database);

export type ListenerPorts = Readonly<{
  settings: Pick<VoiceSettings, "capture" | "duplex" | "sleepAfterSeconds" | "wakePhrases" | "stopPhrases" | "endSilenceMs"> & Partial<Pick<VoiceSettings, "quickEndMs">>;
  frames: AsyncIterable<Int16Array>;
  transcribe: Transcriber;
  queue: Pick<SpeechQueue, "isBusy" | "isPlaying">;
  send: (message: { text: string }) => Promise<unknown>;
  interrupt: () => Promise<void>;
  earcon: (name: Earcon) => Promise<void>;
  /** Told how to ask whether an utterance is being heard, which holds back an earcon. */
  onHearing: (isHearing: () => boolean) => void;
  now: () => number;
  matcher?: IntentMatcher;
  /** The voice front (`ack: "front"`): asked first, its sentence said at once, and the liaison given the message only when the front says it is needed. */
  front?: Readonly<{ answer: (said: string) => Promise<FrontAnswer>; say: (answer: FrontAnswer) => Promise<void> }>;
  /** With `voiceprint` on: whether an utterance's samples are the enrolled person's voice (`voiceprint.ts`). One that is not is dropped unheard, and cannot wake, stop or cut a reply. */
  isEnrolledVoice?: (samples: Int16Array) => boolean;
  /** With `turnModel` on: whether what was heard so far is a finished turn, read from its sound (`turn-ask.ts`); null when the model gives no answer. */
  finishedTurn?: FinishedTurn;
}>;

/**
 * Runs the inbound loop of `options` over `ports` until the frames end, which they do when the signal of `options` aborts, or until `options.endWhenQuiet` says so
 * at a quiet moment: asleep, nothing heard, in hand or playing. An update then restarts the listener between conversations, never in one.
 */
export async function runListener(options: ListenOptions, ports: ListenerPorts): Promise<void> {
  const listener = new Listener(options, ports);
  try {
    await hearUntilEnding(listener, ports.frames);
  } finally {
    await listener.drain();
  }
}

/** Gives `listener` each of `frames` until they end or it answers {@link ENDING}. */
async function hearUntilEnding(listener: Listener, frames: AsyncIterable<Int16Array>): Promise<void> {
  for await (const frame of frames) if (await listener.frame(frame) === ENDING) return;
}

/** The listener's state: awake or asleep, and what it has in hand. */
class Listener {
  readonly #options: ListenOptions;
  readonly #log: (line: string) => void;
  readonly #ports: ListenerPorts;
  readonly #matcher: IntentMatcher;
  readonly #vad = new Vad();
  readonly #hearing: Lane;
  readonly #stops: Lane;
  readonly #cuts: Lane;
  readonly #forwarding: Lane;
  readonly #sounds: Sounds;
  #isAwake = false;
  #lastActivity = 0;
  #lastPlayed = -Infinity;
  /** Whether the utterance being heard was talked over a playing sound for `BARGE_IN_MS`, which cut it: then it is heard as any utterance is. */
  #hasBargedIn = false;
  /** Whether what was said so far is being transcribed to see if the turn is over, and the reading it was asked for, so one pause is asked about once. */
  #checking = false;
  /** Whether the utterance being heard cut a reply that was still playing, and not one that had already ended. */
  #hasCutReply = false;
  /**
   * How long the utterance being heard over a sound must be voiced before it is next checked against the voiceprint: each check that finds another
   * voice moves it on by {@link VERIFIED_BARGE_IN_MS}, so the person is checked again on more of their voice and not refused for good on the first
   * 700 ms, which their own reply's leftover echo can drag under the threshold (2026-12-17: talking over replies scored 0.1 to 0.2, and never cut them).
   */
  #nextBargeInCheckMs = 0;
  #checked: object | null = null;
  /** The transcript the quick end made of the reading `#checked`, kept so the utterance is not transcribed again when its full pause ends it unchanged. */
  #checkedText: string | null = null;
  readonly #turnAsk: TurnAsk | null;

  constructor(options: ListenOptions, ports: ListenerPorts) {
    const log = options.log ?? (() => undefined);
    this.#options = options;
    this.#log = log;
    this.#ports = ports;
    this.#matcher = ports.matcher ?? createIntentMatcher(ports.settings);
    this.#turnAsk = ports.finishedTurn === undefined ? null : new TurnAsk(ports.finishedTurn);
    [this.#hearing, this.#stops, this.#cuts, this.#forwarding, this.#sounds] = [new Lane(log), new Lane(log), new Lane(log), new Lane(log), new Sounds(log)];
    ports.onHearing(() => this.#vad.active);
  }

  async frame(frame: Int16Array): Promise<typeof ENDING | undefined> {
    const at = this.#ports.now();
    this.#hear(frame, at);
    await this.#sleepWhenQuiet(at);
    return this.#isQuiet(at) && this.#options.endWhenQuiet?.() === true ? ENDING : undefined;
  }

  /** Whether nothing is going on at `at`: asleep, nothing being heard or in hand, and no sound playing or just played. */
  #isQuiet(at: number): boolean {
    const isInHand = this.#vad.active || this.#hearing.pending > 0 || this.#forwarding.pending > 0 || this.#stops.pending > 0;
    return !this.#isAwake && !isInHand && !this.#ports.queue.isBusy() && at - this.#lastPlayed >= ECHO_TAIL_MS;
  }

  /** Waits for what is in hand: a message already accepted is forwarded before the listener ends. */
  async drain(): Promise<void> {
    await Promise.all([this.#hearing.drained(), this.#stops.drained(), this.#cuts.drained()]);
    await this.#forwarding.drained();
    await this.#sounds.ended();
  }

  #hear(frame: Int16Array, at: number): void {
    if (this.#ports.queue.isPlaying()) this.#lastPlayed = at;
    const isOverPlayback = at - this.#lastPlayed < ECHO_TAIL_MS;
    if (isOverPlayback && this.#ports.settings.duplex === "half") return this.#hearNothing();
    const before = this.#vad.sofar?.mark ?? null;
    const segment = this.#vad.push(frame, { overPlayback: isOverPlayback, endSilenceMs: this.#endSilenceMs() });
    if (segment === null) {this.#endTurnIfFinished();}
    else {this.#take(segment, { hasCut: this.#hasBargedIn, cutReply: this.#hasCutReply, text: this.#transcriptOf(before) });}
    this.#bargeInWhenTalkedOver();
    if (!this.#vad.active) [this.#hasBargedIn, this.#hasCutReply, this.#nextBargeInCheckMs] = [false, false, 0];
  }

  /**
   * The pause that ends the utterance about to begin: the `endSilenceMs` setting, asleep and awake, so a pause for thought cuts neither a question nor "hey Claude" from the question that follows it,
   * which then arrive as one utterance that starts with the wake phrase.
   */
  #endSilenceMs(): number {
    return this.#ports.settings.endSilenceMs;
  }

  /**
   * After `quickEndMs` of silence, transcribes what was said so far, and ends the turn at once if it reads as finished ({@link soundsFinished}), so a finished sentence is answered after a short pause
   * and a trailing-off one still waits the full `endSilenceMs`. The transcript is kept, so the utterance is not transcribed twice. One that was spoken into again meanwhile is left alone ({@link Vad.finishIf}).
   * Not over a playing reply, where only a stop can be heard.
   */
  #endTurnIfFinished(): void {
    const sofar = this.#vad.sofar;
    if (sofar === null || sofar.segment === null || !this.#mayHear(sofar.segment)) return;
    this.#turnAsk?.ask({ ...sofar, segment: sofar.segment }, (mark) => this.#finishHeard(mark));
    if (this.#turnAsk?.decides(sofar.mark) !== true) this.#quickEnd({ ...sofar, segment: sofar.segment });
  }

  /** The quick end of the transcript: what was said so far (`sofar`) is transcribed, and the turn ends if it reads as finished. */
  #quickEnd(sofar: Readonly<{ segment: Segment; silentMs: number; mark: object }>): void {
    if (this.#checking || !this.#pausedLongEnough(sofar) || isSameReading(this.#checked, sofar.mark)) return;
    [this.#checking, this.#checked, this.#checkedText] = [true, sofar.mark, null];
    void this.#ports.transcribe(sofar.segment.samples, this.#options.signal)
      .then((text) => this.#finishIfFinished(sofar.mark, text))
      .catch(() => undefined)
      .finally(() => { this.#checking = false; });
  }

  /** The quick end's transcript of the reading `mark`, when it made one of that very reading. */
  #transcriptOf(mark: object | null): string | undefined {
    return mark !== null && isSameReading(this.#checked, mark) && this.#checkedText !== null ? this.#checkedText : undefined;
  }

  /** Whether the pause at the end of `sofar` has lasted `quickEndMs`, when the quick end is on. */
  #pausedLongEnough(sofar: Readonly<{ silentMs: number }>): boolean {
    const quick = this.#ports.settings.quickEndMs ?? 0;
    return quick > 0 && sofar.silentMs >= quick;
  }

  /** Whether `segment` is one this listener transcribes now: not one begun over a playing reply, and asleep not one past `ASLEEP_MAX_UTTERANCE_MS`. */
  #mayHear(segment: Segment): boolean {
    return !segment.overPlayback && (this.#isAwake || !isPastAsleepCap(segment.voicedMs));
  }

  #finishIfFinished(mark: object, text: string | null): void {
    if (isSameReading(this.#checked, mark)) this.#checkedText = text;
    if (text !== null && soundsFinished(text)) this.#finishHeard(mark, text);
  }

  /** Ends the utterance of the reading `mark`, if nothing was said into it since, and hears it, with its `text` when it was transcribed already. */
  #finishHeard(mark: object, text?: string): void {
    const segment = this.#vad.finishIf(mark);
    if (segment !== null) this.#hearing.add("hearing an utterance", () => this.#handle(segment, { hasCut: false, ...(text === undefined ? {} : { text }) }));
  }

  #hearNothing(): void {
    this.#vad.reset();
    [this.#hasBargedIn, this.#hasCutReply] = [false, false];
  }

  /** Cuts the speech once an utterance that began over a playing sound has been voiced for `BARGE_IN_MS`. A sound that already ended is not cut, but the person is still heard. */
  #bargeInWhenTalkedOver(): void {
    const heard = this.#vad.heard;
    if (heard === null || this.#hasBargedIn || !this.#canBargeIn() || !heard.overPlayback || heard.voicedMs < Math.max(this.#bargeInMs(), this.#nextBargeInCheckMs)) return;
    if (this.#isEnrolled(this.#vad.sofar?.segment ?? null)) this.#bargeIn();
    else this.#nextBargeInCheckMs = heard.voicedMs + VERIFIED_BARGE_IN_MS;
  }

  /** How long talking over a sound must be voiced to cut it: longer with a voiceprint on, which needs that much to tell the voice. */
  #bargeInMs(): number {
    return this.#ports.isEnrolledVoice === undefined ? BARGE_IN_MS : VERIFIED_BARGE_IN_MS;
  }

  /** Whether `segment` is the enrolled person's voice; any voice is, with no voiceprint on. */
  #isEnrolled(segment: Segment | null): boolean {
    const isEnrolledVoice = this.#ports.isEnrolledVoice;
    return isEnrolledVoice === undefined || (segment !== null && isEnrolledVoice(segment.samples));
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

  /** Queues `segment`, which `hasCut` the speech when the person talked over it (`cutReply` when a reply was still playing to cut), with `text`, its transcript when the quick end made one. What began over a playing sound waits behind nothing else, since all it can do is stop it, unless it cut it: then it is an utterance like any other. */
  #take(segment: Segment, { hasCut, cutReply = false, text }: Readonly<{ hasCut: boolean; cutReply?: boolean; text?: string }>): void {
    if (segment.overPlayback && !hasCut) this.#stops.add("hearing a stop", () => this.#handleOverPlayback(segment));
    else this.#hearing.add("hearing an utterance", () => this.#handle(segment, { hasCut, cutReply, ...(text === undefined ? {} : { text }) }));
  }

  /** Hears `segment`, which `hasCut` the speech when talked over it (`cutReply` when a reply was still playing to cut); `given` is its transcript when the quick end already made one. */
  async #handle(segment: Segment, { hasCut, cutReply = false, text: given }: Readonly<{ hasCut: boolean; cutReply?: boolean; text?: string }>): Promise<void> {
    if (!this.#mayTranscribe(segment)) return;
    const text = given ?? await this.#ports.transcribe(segment.samples, this.#options.signal);
    if (text === null) return;
    const match = this.#matcher.match(text);
    const said = { overReply: hasCut && cutReply, voicedMs: segment.voicedMs, level: segment.level };
    await (this.#isAwake ? this.#heardAwake(text, match, said) : this.#heardAsleep(this.#asleepMatch(text, match), { hasCut, said }));
  }
  /** Whether `segment` is one to transcribe now: asleep, not past `ASLEEP_MAX_UTTERANCE_MS`, and the enrolled voice. */
  #mayTranscribe(segment: Segment): boolean {
    const isTooLongAsleep = !this.#isAwake && isPastAsleepCap(segment.voicedMs);
    return !isTooLongAsleep && this.#isEnrolled(segment);
  }


  /** What `text` asks of a sleeping listener: `match`, or else the wake phrase found later in it, after other talk in the room. */
  #asleepMatch(text: string, match: Match): Match {
    return match.kind === null ? this.#matcher.wakeWithin?.(text) ?? match : match;
  }

  async #handleOverPlayback(segment: Segment): Promise<void> {
    if (segment.voicedMs >= SHORT_UTTERANCE_MS || !this.#isEnrolled(segment)) return;
    const text = await this.#ports.transcribe(segment.samples, this.#options.signal);
    if (text !== null && this.#matcher.match(text).kind === "stop") await this.#stopAndSleep();
  }

  /** Acts on `text`, which `match` read, awake; `said` says whether it cut a reply that was playing (`overReply`). */
  async #heardAwake(text: string, match: Match, said: Said): Promise<void> {
    this.#lastActivity = this.#ports.now();
    if (match.kind === "stop") return this.#stopAndSleep();
    if (match.kind === "sleep") return this.#sleepOnRequest();
    if (match.kind === null) return this.#forward(said.overReply ? `${TALKED_OVER} ${text}` : text, said);
    if (match.rest === "") return this.#sounds.start(this.#ports.earcon("wake"));
    await this.#heardAwake(match.rest, this.#matcher.match(match.rest), said);
  }

  /** Asleep, a stop phrase acts only while there is speech to stop; `hasCut` says there was, and `match` is what was said; `said` is how it was heard, for what it goes on to forward. */
  async #heardAsleep(match: Match, { hasCut, said }: Readonly<{ hasCut: boolean; said: Said }>): Promise<void> {
    const hasSpeechToStop = hasCut || this.#ports.queue.isBusy();
    if (match.kind === "stop" && hasSpeechToStop) return this.#stop();
    if (match.kind !== "wake") return;
    await this.#wake({ answered: match.rest !== "" });
    if (match.rest !== "") await this.#heardAwake(match.rest, this.#matcher.match(match.rest), { ...said, overReply: false });
  }

  /** Wakes. The wake cue is played only when `answered` is false, "hey Claude" on its own: a question said with it gets the acknowledgement instead, so it is not answered twice. */
  async #wake({ answered = false }: Readonly<{ answered?: boolean }> = {}): Promise<void> {
    this.#isAwake = true;
    this.#lastActivity = this.#ports.now();
    if (!answered) this.#sounds.start(this.#ports.earcon("wake"));
    await this.#intent("wake");
  }

  /** Sleeps when asked to ("stop listening"), until the wake phrase. It stops first, as a stop does: the speech, and the liaison's turn, so nothing it was saying is heard after. */
  async #sleepOnRequest(): Promise<void> {
    await this.#stop();
    await this.#goToSleep("bye");
  }

  /** Stops, as a stop does, then sleeps if awake: after a stop, talk in the room is not for the listener until the wake phrase. */
  async #stopAndSleep(): Promise<void> {
    await this.#stop();
    if (this.#isAwake) await this.#goToSleep();
  }

  /** Sleeps until the wake phrase, with the `cue` for it: `bye` when asked to, `sleep` after quiet. */
  async #goToSleep(cue: Earcon = "sleep"): Promise<void> {
    this.#isAwake = false;
    this.#sounds.start(this.#ports.earcon(cue));
    await this.#intent("sleep");
  }

  /** Stops the speech at once, then tells core, which stops it again and interrupts the liaison. */
  async #stop(): Promise<void> {
    try {
      await this.#ports.interrupt();
    } finally {
      await this.#intent("stop");
    }
  }

  async #intent(kind: Intent["kind"]): Promise<void> {
    await this.#options.onIntent?.({ kind });
  }

  /** Puts `text`, heard as `said` says, through core's door. The classifier's answer, such as the refusal of a secret, is spoken back. */
  #forward(text: string, said: Said): void {
    const handled = acceptUtterance(text, { options: this.#options, now: this.#ports.now });
    if (handled.action === "forward") {
      this.#log(`voice: forwarded an utterance voiced for ${secondsOf(said.voicedMs)} s (${wholeDatabase(said.level)} dBFS)`);
      this.#forwarding.add("forwarding a message", () => this.#frontThenForward(text, handled.accepted));
    }
    if (handled.action === "reply") this.#sounds.start(this.#ports.send({ text: handled.text }));
  }

  /**
   * Asks the front about `text`, when there is one, and says its sentence without waiting for it to end; then gives `accepted` to the liaison, unless the front answered it
   * alone. With no front, `accepted` goes straight on.
   */
  async #frontThenForward(text: string, accepted: Parameters<NonNullable<ListenOptions["onForward"]>>[0]): Promise<void> {
    const { front } = this.#ports;
    const answer = front === undefined ? { say: "", pass: true } : await front.answer(text.replace(TALKED_OVER, "").trim());
    if (answer.say !== "") this.#sounds.start(front?.say(answer) ?? Promise.resolve());
    if (answer.pass) await this.#options.onForward?.(accepted);
  }

  async #sleepWhenQuiet(at: number): Promise<void> {
    if (!this.#isAwake) return;
    if (this.#ports.queue.isBusy()) this.#lastActivity = at;
    const isBusy = this.#vad.active || this.#hearing.pending > 0;
    if (!isBusy && at - this.#lastActivity >= this.#ports.settings.sleepAfterSeconds * MS_PER_SECOND) await this.#goToSleep();
  }
}

/** An event of the room saying `text`, accepted by core's `options`. Its id is never used twice, across restarts too: the clock `now`, unless it went back. */
function acceptUtterance(text: string, { options, now }: Readonly<{ options: ListenOptions; now: () => number }>) {
  const { inbound, offsets } = options;
  if (inbound.accept === undefined) throw new Error("core handed the voice listener no inbound.accept");
  const id = Math.max((offsets.read() ?? 0) + 1, now() * MICROSECONDS_PER_MS);
  offsets.write(id);
  const event: InboundEvent = { id, from: IDENTITY.from, kind: "message", text };
  return inbound.accept(event);
}

/** What goes before a message said over a spoken reply: the liaison's brief says what a cut reply means. */
export const TALKED_OVER = "(Said over your spoken reply, which was cut off: they heard only its start.)";
