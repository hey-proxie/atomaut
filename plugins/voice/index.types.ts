import type { PluginCheck } from "../../src/plugins/manifest/doctor.types.ts";
import type { CheckPorts, ProgramFinder } from "./checks.types.ts";
import type { VoiceMatch } from "./enrolment/voiceprint.ts";
import type { Front } from "./front.ts";
import type { HelperClient } from "./helper-link/helper-client.ts";
import type { FinishedTurn } from "./listening/turn-ask.types.ts";
import type { SpeechQueue } from "./queue/queue.ts";
import type { Processes, Sleep } from "./seams.types.ts";
import type { Speaker } from "./send.ts";
import type { VoiceSettings } from "./settings.types.ts";

/** The error a refusal is thrown as: the message says what to do, and `refusal` marks it as one the user must mend. */
export type RefusalMark = { refusal?: boolean };

/** An error thrown as a refusal (see {@link RefusalMark}). */
export type RefusalError = Error & RefusalMark;

/** Whether the process with this pid is still there. */
export type ProcessAlive = (pid: number) => boolean;

/** The options of the voice provider: its settings, the machine it runs on, and the parts it is given in place of the real ones. */
export type VoiceOptions = Readonly<{
  settings: VoiceSettings; fetch: typeof fetch; processes: Processes; findProgram: ProgramFinder;
  stateDir: string; temporaryDirectory: string; now: () => number; sleep: Sleep; log: LogSink;
  /** The program macOS gives the microphone to, and this process's pid: what the listener writes in `microphone.json` for doctor. */
  program: Readonly<{ binary: string; pid: number }>;
  /** The voice helper that records and plays, if and only if `settings.capture` is `"helper"` (HEY-72). */
  helper?: HelperClient;
  /** The voice front, when `settings.ack` is `"front"` (`front.ts`). */
  front?: Front;
  /** The enrolled voice, when `settings.voiceprint` is `"on"` (`voiceprint.ts`). */
  voiceMatch?: Pick<VoiceMatch, "matches">;
  /** Whether what was heard so far is a finished turn, when `settings.turnModel` is `"on"` (`turn-model.ts`). */
  finishedTurn?: FinishedTurn;
}>;

/** What the speaker and the listener of one provider share: the queue, and whether the microphone is in the middle of an utterance. */
export type Shared = { readonly queue: SpeechQueue; isHearing: () => boolean };

/** The enrolled voice a listener is given, when the voiceprint is on and was recorded through the same capture. */
export type VoiceMatchPart = { voiceMatch?: VoiceMatch };

/** The parts of one provider that its listener and speaker share: its options, its shared state, and its speaker. */
export type ProviderParts = Readonly<{ options: VoiceOptions; shared: Shared; speaker: Speaker }>;

/** The ports the doctor rows run on, when they can be made. */
export type PortsResult = Readonly<{ ports: CheckPorts }>;

/** The one doctor row that says why the ports cannot be made, or why the settings are refused. */
export type RowResult = Readonly<{ row: PluginCheck }>;

/** The voice settings, read from the settings given to the plugin. */
export type SettingsResult = Readonly<{ settings: VoiceSettings }>;

/** The overrides a test of the listener makes: its fetch, its program finder and its log. */
export type ListeningOverrides = { fetch?: typeof fetch; findProgram?: ProgramFinder; log?: LogSink };

/** What a test of the listener is run with: the settings of the project, and the overrides. */
export type ListeningOptions = { settings?: Record<string, unknown>; over?: ListeningOverrides };

/** A condition a test waits for, checked again and again until it holds. */
export type Condition = () => boolean;

/** A message as the listener forwards it: its text, when it has one. */
export type MessageText = { text?: string };

/** A place a message is logged: one line of text. */
export type LogSink = (line: string) => void;

/** A folder of stand-in programs, and the path of the file that records their calls. */
export type StandIns = Readonly<{ directory: string; calls: () => string[] }>;

/** A world with a folder of its own, where `build.sh` finds its stand-in programs. */
export type BuildWorld = Readonly<{ directory: string }>;

/** One step of the workflow file: the shell text it runs, when it runs one. */
export type WorkflowStep = Readonly<{ run?: string }>;

/** A text read from something accepted, which may carry none. */
export type TextCarrier = Readonly<{ text?: string }>;
