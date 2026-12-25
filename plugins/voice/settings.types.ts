/** Whether the listener is half duplex, which ignores the microphone while a sound plays, or full duplex, which listens over a reply. */
export type Duplex = "half" | "full";

/** Where the microphone's frames and the speaker come from: `ffmpeg` and `ffplay`/`afplay` (the default), or the signed voice helper, which cancels echo on speakers (HEY-72). */
export type CaptureSource = "ffmpeg" | "helper";

/**
 * How a message the listener took is acknowledged: the `Tink` sound (as `earcons` allows), a short spoken phrase, nothing, or the voice front's sentence (`front.ts`), which
 * answers what was said and is the spoken phrase when the front gives none.
 */
export type Ack = "earcon" | "spoken" | "off" | "front";

/** The settings of the voice plugin, each one as read from the project's `messaging` key. */
export type VoiceSettings = Readonly<{
  sttUrl: string; ttsUrl: string; voice: string; inputDevice: string; capture: CaptureSource; wakePhrases: readonly string[]; stopPhrases: readonly string[];
  sleepAfterSeconds: number; duplex: Duplex; earcons: boolean; speak: boolean;
  endSilenceMs: number; ack: Ack;
  /** The short pause after which what was said so far is transcribed, and the turn ends at once if it reads as finished; 0 waits for `endSilenceMs` every time. */
  quickEndMs: number;
  /** "on": only the voice enrolled by `enrol.ts` is heard (`voiceprint.ts`); what scores under `voiceprintThreshold` against it is dropped unheard. */
  voiceprint: "off" | "on";
  voiceprintThreshold: number;
  /** "on": whether a pause ends the turn is read from the sound of what was said by Smart Turn (`turn-model.ts`), not guessed from its last word. */
  turnModel: "off" | "on";
}>;

/** One reader for each setting: it takes the key's name and its raw value, and gives the value as the setting, or refuses it. */
export type SettingReaders = { [Name in keyof VoiceSettings]: (name: string, value: unknown) => VoiceSettings[Name] };
