import type { ListenOptions } from "../../../src/messaging/providers/provider-contract.ts";
import type { InboundEvent } from "../../../src/messaging/providers/provider-contract.types.ts";
import type { ListenerPorts } from "./listen.types.ts";
import type { DEFAULTS } from "../settings.ts";

/** A room's options for one utterance: how long the words take, in ms. */
export type SayOptions = { ms?: number };

/** The room a listener hears: a scene speaks through it, and the listener's own sounds are told to it. */
export type Room = {
  /** The room is speaking: `words` are what Whisper will hear in it (null for noise), over the milliseconds `options` says. */
  say(words: string | null, options?: SayOptions): Promise<void>;
  /** The room is speaking `words` for `ms`, and has not finished: the utterance is still being heard. `hush` is what ends it. */
  talk(words: string | null, ms: number): Promise<void>;
  hush(): Promise<void>;
  quiet(ms: number): Promise<void>;
  /** A sound of the plugin's own starts (`isPlaying`) or stops. */
  playing(isPlaying: boolean): void;
  queued(isQueued: boolean): void;
};

/** What a test's listener runs with: the settings it overrides, and what answers the room's own keys. */
export type Run = Partial<typeof DEFAULTS> & {
  reply?: (event: InboundEvent) => string | null;
  forward?: (accepted: Readonly<Record<string, unknown>>) => Promise<void> | void;
  offset?: number;
  onIntent?: ListenOptions["onIntent"];
  endWhenQuiet?: ListenOptions["endWhenQuiet"];
  front?: ListenerPorts["front"];
  isEnrolledVoice?: (words: string | null) => boolean;
  /** The turn model's answer for what was heard so far, by its words; the samples it was given are kept in `turnAsked`. */
  finishedTurn?: (words: string | null) => Promise<boolean | null>;
};

/** A scene: what the room says and does, and the list of what the listener did, which it reads as it goes. */
export type Scene = (room: Room, did: string[]) => Promise<void>;

/** A call that wakes a room waiting for its next frame. */
export type Wake = () => void;
