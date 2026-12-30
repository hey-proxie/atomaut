import type { ListenOptions } from "../../../src/messaging/providers/provider-contract.types.ts";
import type { FrontAnswer } from "../front.types.ts";
import type { IntentMatcher } from "../intent.types.ts";
import type { Lane } from "../queue/lane.ts";
import type { SpeechQueue } from "../queue/queue.ts";
import type { Earcon } from "../send.ts";
import type { VoiceSettings } from "../settings.types.ts";
import type { Sounds } from "../speech/sounds.ts";
import type { Transcriber } from "../speech/stt.types.ts";
import type { FinishedTurn } from "./turn-ask.types.ts";
import type { Segment } from "./utterance.types.ts";

/** What was heard of an utterance and how it was heard: whether it cut a reply, how long it was voiced and how loud it was. Never its words. */
export type Said = Readonly<{ overReply: boolean; voicedMs: number; level: number }>;

/** Where the listener's log lines go. */
/** The ports the inbound loop runs over: the settings, the frames of the microphone, and the means to transcribe, queue, send and interrupt. */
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

/** What was said so far of the utterance being heard, with the pause that has lasted at its end. */
export type SofarUtterance = Readonly<{ segment: Segment; silentMs: number; mark: object }>;

/** A pause that has lasted `silentMs`. */
export type PausedFor = Readonly<{ silentMs: number }>;

/** How a segment is heard: whether it cut a reply, whether a reply was still playing to cut, and its transcript when one was made already. */
export type HearOptions = Readonly<{ hasCut: boolean; cutReply?: boolean; text?: string }>;

/** How an utterance heard asleep is handled: whether it cut a reply, and how it was heard. */
export type HeardAsleepOptions = Readonly<{ hasCut: boolean; said: Said }>;

/** The options of waking: whether the question said with the wake phrase was already answered, which then plays no wake cue. */
export type WakeOptions = Readonly<{ answered?: boolean }>;

/** What an accepted event is given to core with: the listener's options, and the clock for its id. */
export type AcceptContext = Readonly<{ options: ListenOptions; now: () => number }>;

/** The lanes of a listener: what is heard, what stops, what cuts, what is forwarded, and the sounds it plays. */
export type Lanes = Readonly<{ hearing: Lane; stops: Lane; cuts: Lane; forwarding: Lane; sounds: Sounds }>;
