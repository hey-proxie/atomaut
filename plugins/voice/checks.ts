// @ts-check
/**
 * module: the voice plugin's doctor rows: each server that must answer and each program that must run, by name (HEY-70)
 *
 * A server is up when it answers at all. The microphone rows are two, because macOS gives the microphone to a PROGRAM and the doctor and the listener service are two programs (HEY-71):
 * - `voice microphone` records three seconds into memory and drops them, so it tests the grant of the program that runs doctor, your terminal. macOS does not fail a program it has not granted: it hands
 *   over exact zeros, so a recording of nothing but zeros is a missing grant.
 * - `voice listener microphone` reads what the running listener wrote about its own microphone (`microphone-state.ts`), so it tests the grant of the node the service runs.
 */
import { join } from "node:path";

import type { PluginDependencies } from "../../src/plugins/manifest.ts";
import type { PluginCheck } from "../../src/plugins/manifest/doctor.types.ts";
import type { CheckPorts, HelperRowPorts, ProgramFinder } from "./checks.types.ts";
import type { HelperClient } from "./helper-link/helper-client.ts";
import { HELPER_PROTOCOL_VERSION } from "./helper-link/helper-client.ts";
import type { HelperStatus } from "./helper-link/helper-client.types.ts";
import type { ProcessAlive } from "./index.types.ts";
import { captureArguments, NO_SOUND_DEVICE } from "./listening/capture.ts";
import { readMicrophoneState } from "./microphone-state.ts";
import type { VoiceSettings } from "./settings.types.ts";
import { isAnswering, speechServers } from "./speech/servers-ready.ts";
import type { Server } from "./speech/servers-ready.types.ts";


const PROBE_TIMEOUT_MS = 3000;
const MICROPHONE_TIMEOUT_MS = 10_000;
/** How long the doctor listens: the three seconds the ticket calls digital silence. */
const RECORD_SECONDS = "3";
/** A recording of nothing but zero bytes: `execAsync` reads the output as UTF-8, where each zero byte is U+0000. */
const ZERO_BYTE = "\u{0}";
/** Whether `text` is nothing but zero bytes, and at least one. */
const isOnlyZeros = (text: string): boolean => text !== "" && text.replaceAll(ZERO_BYTE, "") === "";
const MICROPHONE_SETTINGS = "System Settings › Privacy & Security › Microphone";

const ok = (name: string, detail: string): PluginCheck => ({ name, ok: true, detail, fix: null });
const failed = (name: string, detail: string, fix: string): PluginCheck => ({ name, ok: false, detail, fix });

/**
 * The rows for `settings`, probed through `dependencies` and `ports`. With the voice helper (HEY-72) ffmpeg, ffplay and afplay are not used, so their rows are not shown; the `voice helper` row is shown instead, and the
 * `voice listener microphone` row names the helper app, which holds the grant.
 */
export async function voiceChecks(settings: VoiceSettings, dependencies: Pick<PluginDependencies, "fetch" | "execAsync" | "readFile" | "stateDir" | "mode">, ports: CheckPorts): Promise<PluginCheck[]> {
  const [whisper, kokoro] = speechServers(settings);
  const [whisperRow, kokoroRow, rest] = await Promise.all([
    serverRow(whisper, "sttUrl", dependencies.fetch),
    serverRow(kokoro, "ttsUrl", dependencies.fetch),
    ports.helper === undefined ? ffmpegRows(settings, dependencies, ports) : helperRows(dependencies, { helper: ports.helper, isAlive: ports.isAlive }),
  ]);
  return [whisperRow, kokoroRow, ...rest];
}

/** The rows of a project that records with ffmpeg and plays with ffplay or afplay: the recording of `settings` made through `dependencies`, and what `ports` find of the listener and the player. */
async function ffmpegRows(settings: VoiceSettings, dependencies: Pick<PluginDependencies, "execAsync" | "readFile" | "stateDir">, ports: CheckPorts): Promise<PluginCheck[]> {
  const recording = await recordingRows(settings, dependencies);
  return [...recording, listenerMicrophoneRow(dependencies, ports.isAlive, "node"), playerRow(ports.findProgram)];
}

/** The rows of a project that records and plays with the voice helper of `ports`, probed through `dependencies`. */
async function helperRows(dependencies: Pick<PluginDependencies, "execAsync" | "mode" | "readFile" | "stateDir">, ports: HelperRowPorts): Promise<PluginCheck[]> {
  return [await voiceHelperRow(dependencies, ports.helper), listenerMicrophoneRow(dependencies, ports.isAlive, "VoiceHelper")];
}

/** Whether `server` answers `fetchImpl`; `setting` is the messaging setting that says where it listens, which `atomaut plugin config voice` writes into the place this host holds messaging in. */
async function serverRow(server: Server, setting: "sttUrl" | "ttsUrl", fetchImpl: typeof fetch): Promise<PluginCheck> {
  const { name, url } = server;
  if (await isAnswering(server, fetchImpl, AbortSignal.timeout(PROBE_TIMEOUT_MS))) return ok(`voice ${name}`, `${name} answers at ${url}`);
  return failed(`voice ${name}`, `${name} is not answering at ${url}`, `start ${name}, or point it at where it listens: \`atomaut plugin config voice ${setting}=<url>\`, then restart the listener, which reads its settings when it starts`);
}

/** The ffmpeg row, and the microphone's when there is an ffmpeg to open it with, for the device of `settings`, run through `dependencies`. */
async function recordingRows(settings: VoiceSettings, dependencies: Pick<PluginDependencies, "execAsync">): Promise<PluginCheck[]> {
  const version = await dependencies.execAsync("ffmpeg", ["-version"], { timeoutMs: PROBE_TIMEOUT_MS });
  if (version.status !== 0) return [failed("voice ffmpeg", "ffmpeg not found on PATH", "install ffmpeg (brew install ffmpeg)")];
  return [ok("voice ffmpeg", "ffmpeg runs"), await microphoneRow(settings.inputDevice, dependencies)];
}

/** Records three seconds from `device` through `dependencies`, so the program ends by itself. Nothing but zeros is a microphone macOS has not granted to the program that runs this, or a device that sends no sound. */
async function microphoneRow(device: string, dependencies: Pick<PluginDependencies, "execAsync">): Promise<PluginCheck> {
  const recorded = await dependencies.execAsync("ffmpeg", captureArguments(device, ["-t", RECORD_SECONDS]), { timeoutMs: MICROPHONE_TIMEOUT_MS });
  const isOpened = recorded.status === 0 && recorded.stdout.length > 0;
  if (isOpened && isOnlyZeros(recorded.stdout)) {
    return failed("voice microphone", `the microphone input :${device} gives only digital silence: macOS has not granted the microphone to the program that runs doctor (your terminal app), or ${NO_SOUND_DEVICE}`,
      `${MICROPHONE_SETTINGS}: turn on your terminal app; if it is on, set inputDevice to a device that sends sound`);
  }
  if (isOpened) return ok("voice microphone", `the microphone input :${device} records`);
  return failed("voice microphone", `the microphone input :${device} could not be opened`,
    "allow the microphone for the program that runs the listener, or set inputDevice (`atomaut plugin config voice inputDevice=<device>`) to a device `ffmpeg -f avfoundation -list_devices true -i \"\"` lists");
}

/** What the running listener says about its own microphone, read through `dependencies` and told alive or gone by `isAlive`: it runs under the grant of its `program` (node, or the voice helper), which doctor's recording cannot vouch for. */
function listenerMicrophoneRow(dependencies: Pick<PluginDependencies, "readFile" | "stateDir">, isAlive: ProcessAlive, program: "node" | "VoiceHelper"): PluginCheck {
  const name = "voice listener microphone";
  const heard = readMicrophoneState(join(dependencies.stateDir, "voice"), dependencies.readFile);
  if (heard === null) return ok(name, "the listener service has not opened the microphone yet");
  const { binary, pid } = heard;
  if (heard.state === "hearing") return ok(name, isAlive(pid) ? `the listener (${binary}) hears the microphone` : `the last listener (${binary}) heard the microphone; it is not running`);
  if (!isAlive(pid)) return ok(name, "the last listener heard only silence; it is not running");
  return failed(name, `the listener (${binary}) hears only digital silence: macOS has not granted it the microphone, or its input device sends no sound`,
    `${MICROPHONE_SETTINGS}: turn on ${program} (${binary}). If it is not listed, run \`atomaut stop listener; atomaut start listener\` with the Mac unlocked and allow the prompt`);
}

const BUILD_HELPER = "build and sign it on this Mac: sh plugins/voice/helper/build.sh";

/** Whether the voice `helper` is built and signed (`dependencies` read the app and run `codesign`), speaks this plugin's protocol and, when it runs, has the microphone. It starts nothing: a doctor row does not open an app. */
async function voiceHelperRow(dependencies: Pick<PluginDependencies, "execAsync" | "mode">, helper: HelperClient): Promise<PluginCheck> {
  const name = "voice helper";
  if (dependencies.mode(helper.app) === null) return failed(name, `${helper.app} is not there`, BUILD_HELPER);
  const verified = await dependencies.execAsync("codesign", ["--verify", "--strict", helper.app], { timeoutMs: PROBE_TIMEOUT_MS });
  if (verified.status !== 0) return failed(name, `${helper.app} does not pass codesign --verify: ${verified.stderr.trim() || "it could not run"}`, BUILD_HELPER);
  const status = await runningOrNull(helper);
  if (status === null) return ok(name, `${helper.app} is built and signed; it is not running, and starts when the listener or a reply needs it`);
  if (status.version !== HELPER_PROTOCOL_VERSION) return failed(name, `the running helper speaks protocol ${status.version}, and this plugin ${HELPER_PROTOCOL_VERSION}`, `rebuild it, and quit the old one: sh plugins/voice/helper/build.sh`);
  if (status.microphone === "denied") return failed(name, "macOS has denied the microphone to the voice helper", `${MICROPHONE_SETTINGS}: turn on VoiceHelper`);
  return ok(name, `the helper runs (protocol ${status.version}) and the microphone is ${status.microphone}`);
}

/**
 * What a running helper says of itself, or null when it cannot say.
 * @param helper The voice helper to ask.
 */
async function runningOrNull(helper: HelperClient): Promise<HelperStatus | null> {
  try {
    return await helper.running();
  } catch {
    return null;
  }
}

function playerRow(findProgram: ProgramFinder): PluginCheck {
  const player = findProgram("ffplay") ?? findProgram("afplay");
  return player === null ? failed("voice player", "neither ffplay nor afplay is on PATH", "install ffmpeg (brew install ffmpeg), which brings ffplay")
    : ok("voice player", `replies are played by ${player}`);
}
