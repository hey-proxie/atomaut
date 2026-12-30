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
 *
 * `listen/` holds what an utterance goes through: the awake and asleep conversation, the barge-in, the quick end and the forwarding.
 */
import type { ListenOptions } from "../../../src/messaging/providers/provider-contract.types.ts";
import type { LogSink } from "../index.types.ts";
import { createIntentMatcher } from "../intent.ts";
import type { IntentMatcher, Match } from "../intent.types.ts";
import { Lane } from "../queue/lane.ts";
import { Sounds } from "../speech/sounds.ts";
import type { HearOptions, Lanes, ListenerPorts } from "./listen.types.ts";
import { BargeIn } from "./listen/barge-in.ts";
import { Conversation } from "./listen/conversation.ts";
import { isEnrolled } from "./listen/enrolled-voice.ts";
import { ECHO_TAIL_MS, isPastAsleepCap, SHORT_UTTERANCE_MS } from "./listen/limits.ts";
import { QuickEnd } from "./listen/quick-end.ts";
import type { Segment } from "./utterance.types.ts";
import { Vad } from "./vad.ts";

/** What a frame answers when the listener ends at a quiet moment. */
const ENDING = "ending";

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

/** The listener: it takes the frames of the microphone, and gives each utterance to the conversation. */
class Listener {
  readonly #options: ListenOptions;
  readonly #ports: ListenerPorts;
  readonly #matcher: IntentMatcher;
  readonly #vad = new Vad();
  readonly #lanes: Lanes;
  readonly #conversation: Conversation;
  readonly #bargeIn: BargeIn;
  readonly #quickEnd: QuickEnd;
  #lastPlayed = -Infinity;

  constructor(options: ListenOptions, ports: ListenerPorts) {
    const log = options.log ?? (() => undefined);
    this.#options = options;
    this.#ports = ports;
    this.#matcher = ports.matcher ?? createIntentMatcher(ports.settings);
    this.#lanes = lanesOf(log);
    this.#conversation = new Conversation({ context: { options, ports, lanes: this.#lanes, log }, matcher: this.#matcher, vad: this.#vad });
    this.#bargeIn = new BargeIn({ ports, vad: this.#vad, cuts: this.#lanes.cuts, log });
    this.#quickEnd = this.#quickEndOf();
    ports.onHearing(() => this.#vad.active);
  }

  /** The quick end, which gives an utterance it ended to the hearing lane. */
  #quickEndOf(): QuickEnd {
    return new QuickEnd({
      ports: this.#ports, vad: this.#vad, signal: this.#options.signal, isAwake: () => this.#conversation.isAwake,
      heard: (segment, text) => this.#lanes.hearing.add("hearing an utterance", () => this.#handle(segment, { hasCut: false, ...(text !== undefined && { text }) })),
    });
  }

  async frame(frame: Int16Array): Promise<typeof ENDING | undefined> {
    const at = this.#ports.now();
    this.#hear(frame, at);
    await this.#conversation.sleepWhenQuiet(at);
    return this.#isQuiet(at) && this.#options.endWhenQuiet?.() === true ? ENDING : undefined;
  }

  /** Whether nothing is going on at `at`: asleep, nothing being heard or in hand, and no sound playing or just played. */
  #isQuiet(at: number): boolean {
    const isInHand = this.#vad.active || this.#lanes.hearing.pending > 0 || this.#lanes.forwarding.pending > 0 || this.#lanes.stops.pending > 0;
    return !this.#conversation.isAwake && !isInHand && !this.#ports.queue.isBusy() && at - this.#lastPlayed >= ECHO_TAIL_MS;
  }

  /** Waits for what is in hand: a message already accepted is forwarded before the listener ends. */
  async drain(): Promise<void> {
    await Promise.all([this.#lanes.hearing.drained(), this.#lanes.stops.drained(), this.#lanes.cuts.drained()]);
    await this.#lanes.forwarding.drained();
    await this.#lanes.sounds.ended();
  }

  #hear(frame: Int16Array, at: number): void {
    if (this.#ports.queue.isPlaying()) this.#lastPlayed = at;
    const isOverPlayback = at - this.#lastPlayed < ECHO_TAIL_MS;
    if (isOverPlayback && this.#ports.settings.duplex === "half") return this.#hearNothing();
    const before = this.#vad.sofar?.mark ?? null;
    const segment = this.#vad.feed(frame, { overPlayback: isOverPlayback, endSilenceMs: this.#endSilenceMs() });
    if (segment === null) {this.#quickEnd.endIfFinished();}
    else {this.#take(segment, { hasCut: this.#bargeIn.hasCut, cutReply: this.#bargeIn.hasCutReply, text: this.#quickEnd.transcriptOf(before) });}
    this.#bargeIn.cutWhenTalkedOver();
    if (!this.#vad.active) this.#bargeIn.end();
  }

  /**
   * The pause that ends the utterance about to begin: the `endSilenceMs` setting, asleep and awake, so a pause for thought cuts neither a question nor "hey Claude" from the question that follows it,
   * which then arrive as one utterance that starts with the wake phrase.
   */
  #endSilenceMs(): number {
    return this.#ports.settings.endSilenceMs;
  }

  #hearNothing(): void {
    this.#vad.reset();
    this.#bargeIn.forget();
  }

  /** Queues `segment`, which `hasCut` the speech when the person talked over it (`cutReply` when a reply was still playing to cut), with `text`, its transcript when the quick end made one. What began over a playing sound waits behind nothing else, since all it can do is stop it, unless it cut it: then it is an utterance like any other. */
  #take(segment: Segment, { hasCut, cutReply = false, text }: HearOptions): void {
    if (!hasCut && segment.overPlayback) this.#lanes.stops.add("hearing a stop", () => this.#handleOverPlayback(segment));
    else this.#lanes.hearing.add("hearing an utterance", () => this.#handle(segment, { hasCut, cutReply, ...(text !== undefined && { text }) }));
  }

  /** Hears `segment`, which `hasCut` the speech when talked over it (`cutReply` when a reply was still playing to cut); `given` is its transcript when the quick end already made one. */
  async #handle(segment: Segment, { hasCut, cutReply = false, text: given }: HearOptions): Promise<void> {
    if (!this.#mayTranscribe(segment)) return;
    const text = given ?? await this.#ports.transcribe(segment.samples, this.#options.signal);
    if (text === null) return;
    const match = this.#matcher.match(text);
    const said = { overReply: hasCut && cutReply, voicedMs: segment.voicedMs, level: segment.level };
    await (this.#conversation.isAwake ? this.#conversation.heardAwake(text, match, said) : this.#conversation.heardAsleep(this.#asleepMatch(text, match), { hasCut, said }));
  }

  /** Whether `segment` is one to transcribe now: asleep, not past `ASLEEP_MAX_UTTERANCE_MS`, and the enrolled voice. */
  #mayTranscribe(segment: Segment): boolean {
    const isTooLongAsleep = !this.#conversation.isAwake && isPastAsleepCap(segment.voicedMs);
    return !isTooLongAsleep && isEnrolled(this.#ports, segment);
  }

  /** What `text` asks of a sleeping listener: `match`, or else the wake phrase found later in it, after other talk in the room. */
  #asleepMatch(text: string, match: Match): Match {
    return match.kind === null ? this.#matcher.wakeWithin?.(text) ?? match : match;
  }

  async #handleOverPlayback(segment: Segment): Promise<void> {
    if (segment.voicedMs >= SHORT_UTTERANCE_MS || !isEnrolled(this.#ports, segment)) return;
    const text = await this.#ports.transcribe(segment.samples, this.#options.signal);
    if (text !== null && this.#matcher.match(text).kind === "stop") await this.#conversation.stopAndSleep();
  }
}

/** The lanes of a listener, each told through `log`. */
function lanesOf(log: LogSink): Lanes {
  return { hearing: new Lane(log), stops: new Lane(log), cuts: new Lane(log), forwarding: new Lane(log), sounds: new Sounds(log) };
}
