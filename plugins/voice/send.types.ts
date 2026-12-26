import type { LogSink, VoiceOptions } from "./index.types.ts";
import type { FakeOptions } from "./fakes/fake-processes.types.ts";
import type { SpeechQueue } from "./queue/queue.ts";
import type { Sleep } from "./seams.types.ts";
import type { Ack } from "./settings.types.ts";
import type { Synthesis } from "./speech/tts.types.ts";

/** What a speaker is given: the speech queue, the synthesis, how to sleep and tell the time, what is logged, the settings it obeys, and what it tells of the microphone. */
export type SpeakerPorts = Readonly<{
  queue: SpeechQueue; synthesis: Synthesis; sleep: Sleep; now: () => number; log: LogSink;
  settings: Readonly<{ earcons: boolean; speak: boolean; ack?: Ack }>;
  /** Told each reply the liaison gives, as it is said: the voice front's memory of the conversation. */
  told?: (reply: string) => void;
  /** Whether the microphone is in the middle of an utterance: no earcon is played over it. */
  isHearing: () => boolean;
}>;

/** What a send answers: its message reference, whether it was silent, its audience, and whether an interrupt cut it. */
export type Sent = { messageRef: string; silent: boolean; audience: string; interrupted?: boolean };

/** A message to say: its text, and the audience it is for when it names one. */
export type SpokenMessage = Readonly<{ text: string; audience?: string }>;

/** The options of a test voice: the fake programs' options, the settings, the players on PATH, and what replaces the rest of the provider's options. */
export type VoiceSetup = FakeOptions & { settings?: Record<string, unknown>; players?: string[]; over?: Partial<VoiceOptions> };

/** The options of a test speaker: its `ack` setting, and whether the person is talking. */
export type FrontSpeakerOptions = { ack?: "front" | "spoken"; isHearing?: () => boolean };

/** Options that carry an abort signal, for a test fake that waits on it. */
export type SignalInit = { signal: AbortSignal };
