// @ts-check
/**
 * module: the voice plugin -- a microphone and a speaker as the messaging provider, behind the messaging contract 1.2 (HEY-70)
 *
 * `listen` is a microphone loop (`listen.ts`) over a Whisper on this machine, and `send` is speech (`send.ts`) from a Kokoro on this machine. No model code is
 * here. It keeps no secret and pairs with nobody: its identity is whoever is in the room, so what it forwards is never taken as verified.
 *
 * IT IMPORTS CORE'S TYPES ONLY (ADR 0001). `create` wires the real programs and files, and `createVoiceProvider` is what a test drives with its own.
 */
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import type { ListenOptions, MessagingPair, MessagingProvider } from "../../src/plugins/contracts/messaging.ts";
import type { PluginCheck, PluginDeps as PluginDependencies, PluginSettings } from "../../src/plugins/manifest.ts";
import { captureFrames } from "./capture.ts";
import { Front, type FrontAnswer } from "./front.ts";
import { type CheckPorts, voiceChecks } from "./checks.ts";
import { HelperClient, helperAppAt, helperSocketAt } from "./helper-client.ts";
import { IDENTITY, type ListenerPorts, runListener } from "./listen.ts";
import { forgetMicrophoneState, recordMicrophoneState } from "./microphone-state.ts";
import { SpeechQueue } from "./queue.ts";
import { reasonOf } from "./reason.ts";
import { type Processes, realProcesses, realSleep, type Sleep } from "./seams.ts";
import { type Server, speechServers, waitForServers } from "./servers-ready.ts";
import { MAX_TEXT, Speaker } from "./send.ts";
import { type VoiceSettings, voiceSettings } from "./settings.ts";
import { createTranscriber } from "./stt.ts";
import type { FinishedTurn } from "./turn-ask.ts";
import { lazyFinishedTurn, turnModelPath } from "./turn-model.ts";
import { captureOfPrint, modelPath, readVoiceprint, sherpaEmbed, VoiceMatch } from "./voiceprint.ts";

export type VoiceOptions = Readonly<{
  settings: VoiceSettings; fetch: typeof fetch; processes: Processes; findProgram: (name: string) => string | null;
  stateDir: string; temporaryDirectory: string; now: () => number; sleep: Sleep; log: (line: string) => void;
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
type Shared = { readonly queue: SpeechQueue; isHearing: () => boolean };

/** The voice provider of the project's `settings`, given `deps`. THROWS a refusal for `capture: "helper"` on a machine that is not a Mac: the helper is an app, and nothing mends that by waiting. */
export function create(settings: PluginSettings, dependencies: PluginDependencies): MessagingProvider {
  const voice = voiceSettings(settings);
  const helper = voice.capture === "helper" ? helperOn(dependencies, process.platform) : undefined;
  return createVoiceProvider({
    settings: voice, fetch: dependencies.fetch, processes: realProcesses, findProgram: programOnPath(dependencies), stateDir: dependencies.stateDir,
    temporaryDirectory: tmpdir(), now: Date.now, sleep: realSleep, log: dependencies.log, program: { binary: helper?.app ?? process.execPath, pid: process.pid },
    ...(helper === undefined ? {} : { helper }),
    ...(voice.ack === "front" ? { front: frontOf(dependencies) } : {}),
    ...voiceMatchFor(dependencies, voice),
    ...(voice.turnModel === "on" ? { finishedTurn: lazyFinishedTurn({ path: turnModelPath(dependencies.stateDir), fetch: dependencies.fetch, log: dependencies.log }) } : {}),
  });
}

/**
 * The voice match of `voice`, read from the state directory of `deps` and logged to its log, for the listener's options: none with the voiceprint off, or enrolled through another capture than the listener's. Echo cancelling changes how a voice
 * scores (measured 2026-12-17: the owner scored 0.11 on average through the helper against a print recorded through ffmpeg, under the 0.35 threshold), so such a print would drop the
 * enrolled person too, wake phrase and all. It is set aside, said once in the log, until the person enrols again through the listener's capture.
 */
export function voiceMatchFor(dependencies: Pick<PluginDependencies, "stateDir" | "log">, voice: Pick<VoiceSettings, "voiceprint" | "voiceprintThreshold" | "capture">): { voiceMatch?: VoiceMatch } {
  if (voice.voiceprint !== "on") return {};
  const print = readVoiceprint(dependencies.stateDir);
  if (captureOfPrint(print) !== voice.capture) {
    dependencies.log(`voice: the voiceprint was recorded through ${captureOfPrint(print)}, and the listener hears through ${voice.capture}, so it is not used: enrol again with atomaut voice:enrol${voice.capture === "helper" ? " --helper" : ""}`);
    return {};
  }
  return { voiceMatch: new VoiceMatch({ embed: sherpaEmbed(modelPath(dependencies.stateDir)), print: print.embedding, threshold: voice.voiceprintThreshold, log: dependencies.log }) };
}

/** The voice front of the user of `deps`: `claude` on their `PATH`, in a folder of its own under the state directory. */
export function frontOf(dependencies: Pick<PluginDependencies, "env" | "mode" | "stateDir" | "log">): Front {
  return new Front({ processes: realProcesses, claude: programOnPath(dependencies)("claude"), folder: join(dependencies.stateDir, "voice", "front"), log: dependencies.log, wait: realSleep });
}

/** The client of the voice helper installed for the user of `deps`. THROWS a refusal when `platform` is not macOS. */
function helperOn(dependencies: Pick<PluginDependencies, "env" | "stateDir" | "mode">, platform: string): HelperClient {
  if (platform !== "darwin") throw Object.assign(new TypeError(`voice: messaging.capture "helper" needs macOS, and this is ${platform}`), { refusal: true });
  return voiceHelperOf(dependencies);
}

/** The client of the voice helper installed for the user of `deps`, whatever the machine. */
export function voiceHelperOf(dependencies: Pick<PluginDependencies, "env" | "stateDir" | "mode">): HelperClient {
  return new HelperClient({
    app: helperAppAt(dependencies.env.HOME ?? homedir()), socket: helperSocketAt(dependencies.stateDir), processes: realProcesses, sleep: realSleep, exists: (path) => dependencies.mode(path) !== null,
  });
}

/** Builds the provider from `options`. It reads and writes nothing until it is asked to listen or send. */
export function createVoiceProvider(options: VoiceOptions): MessagingProvider {
  assertHelperMatchesCapture(options);
  const shared = sharedBy(options);
  const speaker = speakerOf(options, shared);
  return {
    id: "voice", capabilities: capabilitiesOf(options.settings), identity: IDENTITY,
    send: (message) => speaker.send(message),
    interrupt: () => speaker.interrupt(),
    listen: (listening) => listenWith(listening, { options, shared, speaker }),
  };
}

/** What the voice provider of `settings` declares: spoken, 600 characters, one destination, the `duplex` of the project, that it acknowledges each message aloud when its `ack` is the voice front, and that it restarts itself at a quiet moment. */
function capabilitiesOf(settings: VoiceSettings): MessagingProvider["capabilities"] {
  return Object.freeze({ silent: false, buttons: false, replies: false, conversation: false, maxText: MAX_TEXT, destinations: 1, spoken: true, duplex: settings.duplex, acknowledges: settings.ack === "front", restartsWhenQuiet: true });
}

/** THROWS when `options` give a `helper` and the `settings` say `capture` is not `"helper"`, or the other way round: one of them would be ignored. */
function assertHelperMatchesCapture({ settings, helper }: VoiceOptions): void {
  if ((settings.capture === "helper") !== (helper !== undefined)) throw new TypeError('voice: a helper is given if and only if messaging.capture is "helper"');
}

function sharedBy({ stateDir, now, processes }: VoiceOptions): Shared {
  return { queue: new SpeechQueue({ directory: join(stateDir, "voice"), now, isAlive: processes.isAlive }), isHearing: () => false };
}

function speakerOf(options: VoiceOptions, shared: Shared): Speaker {
  const { settings, processes, findProgram, temporaryDirectory, sleep, now, log } = options;
  const synthesis = { url: settings.ttsUrl, voice: settings.voice, fetch: options.fetch, processes, findProgram, temporaryDirectory, ...(options.helper === undefined ? {} : { helper: options.helper }) };
  const told = options.front === undefined ? {} : { told: (reply: string) => options.front?.told(reply) };
  return new Speaker({ queue: shared.queue, synthesis, sleep, now, log, settings, isHearing: () => shared.isHearing(), ...told });
}

/**
 * The microphone loop of the provider built from `parts`, until `listening` aborts it. It opens the microphone once Whisper and Kokoro answer, which launchd does not order for it, and
 * however long that takes; a stop, or a replaced release, ends the wait with the microphone never opened.
 */
async function listenWith(listening: ListenOptions, parts: Readonly<{ options: VoiceOptions; shared: Shared; speaker: Speaker }>): Promise<void> {
  const { options } = parts;
  forgetEarlierMicrophone(options);
  const areAnswering = await waitForServers(serversNeeded(options.settings), {
    fetch: options.fetch, sleep: listening.sleep, now: options.now, log: options.log, signal: listening.signal, endWhenQuiet: listening.endWhenQuiet,
  });
  if (!areAnswering) return;
  options.front?.warm();
  return listenThenCloseFront(listening, parts);
}

/** Drops what an earlier listener recorded of its microphone under `stateDir`, which the wait for the servers would otherwise leave doctor reading for as long as it lasts; a failure goes to `log`. */
function forgetEarlierMicrophone({ stateDir, log }: Pick<VoiceOptions, "stateDir" | "log">): void {
  const failure = forgetMicrophoneState(join(stateDir, "voice"));
  if (failure !== null) log(`voice: could not remove the earlier record of the microphone: ${failure}`);
}

/** The microphone loop of `parts` until `listening` aborts it, with the voice front, if any, ended after it. */
async function listenThenCloseFront(listening: ListenOptions, parts: Readonly<{ options: VoiceOptions; shared: Shared; speaker: Speaker }>): Promise<void> {
  try {
    return await runListener(listening, portsOf(listening, parts));
  } finally {
    parts.options.front?.close();
  }
}

/** The servers the listener of `settings` cannot do without: Whisper always, and Kokoro unless `speak` is off, when replies are only logged and it is never asked. */
function serversNeeded(settings: VoiceSettings): readonly Server[] {
  const [whisper, kokoro] = speechServers(settings);
  return settings.speak ? [whisper, kokoro] : [whisper];
}

/** What the inbound loop of `listening` is given for the provider built from `parts`: the microphone, Whisper, the speaker, and what the microphone tells. */
function portsOf(listening: ListenOptions, parts: Readonly<{ options: VoiceOptions; shared: Shared; speaker: Speaker }>): ListenerPorts {
  const { options, shared, speaker } = parts;
  const { settings, now } = options;
  return {
    settings, queue: shared.queue, now, frames: framesOf(listening, options, new MicrophoneReports(options, speaker)),
    transcribe: createTranscriber({ url: settings.sttUrl, fetch: options.fetch }),
    send: (message) => speaker.send(message), interrupt: () => speaker.interrupt(), earcon: (name) => speaker.earcon(name),
    onHearing: (isHearing) => { shared.isHearing = isHearing; },
    ...(options.finishedTurn === undefined ? {} : { finishedTurn: options.finishedTurn }), ...(options.voiceMatch === undefined ? {} : { isEnrolledVoice: (samples: Int16Array) => options.voiceMatch?.matches(samples) ?? true }),
    ...(options.front === undefined ? {} : { front: { answer: (said: string) => options.front?.answer(said) ?? Promise.resolve({ say: "", pass: true }), say: (answer: FrontAnswer) => speaker.front(answer) } }),
  };
}

/** The frames of the microphone of `options`' listener `listening`: from the voice helper when the project has one, else from ffmpeg, with what it hears and what it does not told to `reports`. */
function framesOf(listening: ListenOptions, options: VoiceOptions, reports: MicrophoneReports): AsyncIterable<Int16Array> {
  const { settings, processes, log } = options;
  return captureFrames({
    device: settings.inputDevice, processes, sleep: listening.sleep, log, signal: listening.signal, binary: options.program.binary, onSilence: () => reports.silent(), onHearing: () => reports.heard(),
    ...(options.helper === undefined ? {} : { helper: options.helper }),
  });
}

/**
 * What the capture tells of the microphone of `options`' listener. It is written to `<state>/voice/microphone.json`, which `atomaut doctor` reads, since doctor's own recording is under another program's grant.
 * The first time this process hears the microphone, it plays the "listening" sound through `speaker` (the `sleep` one: listening, and asleep until it hears its name), which `earcons: false` silences.
 */
class MicrophoneReports {
  readonly #options: VoiceOptions;
  readonly #speaker: Speaker;
  #isFirstHearing = true;

  constructor(options: VoiceOptions, speaker: Speaker) {
    this.#options = options;
    this.#speaker = speaker;
  }

  silent(): void {
    this.#record("silent");
  }

  heard(): void {
    this.#record("hearing");
    if (this.#isFirstHearing) void this.#speaker.earcon("sleep");
    this.#isFirstHearing = false;
  }

  #record(state: "silent" | "hearing"): void {
    const { stateDir, program, now, log } = this.#options;
    const failure = recordMicrophoneState(join(stateDir, "voice"), { state, binary: program.binary, pid: program.pid, at: new Date(now()).toISOString() });
    if (failure !== null) log(`voice: could not record that the microphone is ${state}: ${failure}`);
  }
}

/** Where `name` is on the `PATH` of `deps`, or null. */
function programOnPath(dependencies: Pick<PluginDependencies, "env" | "mode">): (name: string) => string | null {
  const directories = (dependencies.env.PATH ?? "").split(delimiter).filter((directory) => directory !== "");
  return (name) => directories.map((directory) => join(directory, name)).find((path) => ((dependencies.mode(path) ?? 0) & 0o111) !== 0) ?? null;
}

export async function doctorChecks(settings: PluginSettings, dependencies: PluginDependencies): Promise<readonly PluginCheck[]> {
  const read = settingsOrRow(settings);
  return "row" in read ? [read.row] : checksOrRow(read.settings, dependencies);
}

/** The rows for `settings` probed through `deps`, or, when the ports of the voice helper cannot be made (a socket path macOS could never bind, say), the one row that says why. */
async function checksOrRow(settings: VoiceSettings, dependencies: PluginDependencies): Promise<readonly PluginCheck[]> {
  const ports = portsOrRow(settings, dependencies);
  return "row" in ports ? [ports.row] : voiceChecks(settings, dependencies, ports.ports);
}

/** What the rows ask of the machine of `deps`, with the voice helper when `settings` name one; or the row that says why the helper cannot be reached. Nothing else is caught: a failure of the ffmpeg rows is doctor's to show. */
function portsOrRow(settings: VoiceSettings, dependencies: PluginDependencies): Readonly<{ ports: CheckPorts }> | Readonly<{ row: PluginCheck }> {
  const ports = { findProgram: programOnPath(dependencies), isAlive: realProcesses.isAlive };
  return settings.capture === "helper" ? withHelperOrRow(ports, dependencies) : { ports };
}

/** `ports` with the voice helper of `deps`, or the row that says why it cannot be made. */
function withHelperOrRow(ports: CheckPorts, dependencies: PluginDependencies): Readonly<{ ports: CheckPorts }> | Readonly<{ row: PluginCheck }> {
  try {
    return { ports: { ...ports, helper: voiceHelperOf(dependencies) } };
  } catch (error) {
    return { row: { name: "voice helper", ok: false, detail: reasonOf(error), fix: "correct the capture setting (`atomaut plugin config voice capture=<value>`), or the state directory the helper's socket lives in" } };
  }
}

/** The settings read from `given`, or the one row that says why they are refused. */
function settingsOrRow(given: PluginSettings): Readonly<{ settings: VoiceSettings }> | Readonly<{ row: PluginCheck }> {
  try {
    return { settings: voiceSettings(given) };
  } catch (error) {
    return { row: { name: "voice settings", ok: false, detail: reasonOf(error), fix: "correct that setting: `atomaut plugin config voice <key>=<value>`" } };
  }
}

export const onboardSteps = [] as const;

/** There is nothing to pair, no account and no secret: it only says so through `print`. */
export const pair: MessagingPair = async ({ print }) => {
  print("voice needs no pairing: run atomaut doctor for its self-test");
  return 0;
};
