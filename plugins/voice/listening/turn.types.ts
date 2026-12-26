import type { SpeechQueue } from "../queue/queue.ts";
import type { Sleep } from "../seams.types.ts";
import type { Playback } from "../speech/tts.types.ts";

/** What a turn at the speaker is given: the speech queue, how to sleep, and the clock. */
export type TurnPorts = Readonly<{ queue: SpeechQueue; sleep: Sleep; now: () => number }>;

/** How a turn ended: whether an interrupt cut it. */
export type Outcome = Readonly<{ interrupted: boolean }>;

/** Plays one `Playback` during a turn, and resolves when it has played. */
export type Play = (playback: Playback) => Promise<void>;
