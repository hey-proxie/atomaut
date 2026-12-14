// @ts-check
/**
 * module: the voice plugin's doctor rows: each server that must answer and each program that must run, by name (HEY-70)
 *
 * A server is up when it answers at all. The microphone row records one second into memory and drops it; whether macOS hands over silence in place of the
 * microphone's sound (a missing permission) is the service's to check (HEY-71).
 */
import type { PluginCheck, PluginDeps } from "../../src/plugins/manifest.ts";
import { captureArgs } from "./capture.ts";
import type { VoiceSettings } from "./settings.ts";

const PROBE_TIMEOUT_MS = 3000;
const MICROPHONE_TIMEOUT_MS = 10_000;

const ok = (name: string, detail: string): PluginCheck => ({ name, ok: true, detail, fix: null });
const failed = (name: string, detail: string, fix: string): PluginCheck => ({ name, ok: false, detail, fix });

type Server = Readonly<{ name: string; url: string; path: string; setting: "sttUrl" | "ttsUrl" }>;

/** The rows for `settings`, probed through `deps`; `findProgram` is where a player is looked for. */
export async function voiceChecks(settings: VoiceSettings, deps: Pick<PluginDeps, "fetch" | "execAsync">, findProgram: (name: string) => string | null): Promise<PluginCheck[]> {
  const [whisper, kokoro, recording] = await Promise.all([
    serverRow({ name: "Whisper", url: settings.sttUrl, path: "/models", setting: "sttUrl" }, deps.fetch),
    serverRow({ name: "Kokoro", url: settings.ttsUrl, path: "/audio/voices", setting: "ttsUrl" }, deps.fetch),
    recordingRows(settings, deps),
  ]);
  return [whisper, kokoro, ...recording, playerRow(findProgram)];
}

/** Whether `server` answers `fetchImpl`. */
async function serverRow(server: Server, fetchImpl: typeof fetch): Promise<PluginCheck> {
  const { name, url, path, setting } = server;
  try {
    await fetchImpl(`${url}${path}`, { redirect: "manual", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    return ok(`voice ${name}`, `${name} answers at ${url}`);
  } catch {
    return failed(`voice ${name}`, `${name} is not answering at ${url}`, `start ${name}, or point messaging.${setting} in project.json at where it listens`);
  }
}

/** The ffmpeg row, and the microphone's when there is an ffmpeg to open it with, for the device of `settings`, run through `deps`. */
async function recordingRows(settings: VoiceSettings, deps: Pick<PluginDeps, "execAsync">): Promise<PluginCheck[]> {
  const version = await deps.execAsync("ffmpeg", ["-version"], { timeoutMs: PROBE_TIMEOUT_MS });
  if (version.status !== 0) return [failed("voice ffmpeg", "ffmpeg not found on PATH", "install ffmpeg (brew install ffmpeg)")];
  return [ok("voice ffmpeg", "ffmpeg runs"), await microphoneRow(settings.inputDevice, deps)];
}

/** Records one second from `device` through `deps`, so the program ends by itself. */
async function microphoneRow(device: string, deps: Pick<PluginDeps, "execAsync">): Promise<PluginCheck> {
  const recorded = await deps.execAsync("ffmpeg", captureArgs(device, ["-t", "1"]), { timeoutMs: MICROPHONE_TIMEOUT_MS });
  if (recorded.status === 0 && recorded.stdout.length > 0) return ok("voice microphone", `the microphone input :${device} records`);
  return failed("voice microphone", `the microphone input :${device} could not be opened`,
    "allow the microphone for the program that runs the listener, or set messaging.inputDevice to a device `ffmpeg -f avfoundation -list_devices true -i \"\"` lists");
}

function playerRow(findProgram: (name: string) => string | null): PluginCheck {
  const player = findProgram("ffplay") ?? findProgram("afplay");
  return player === null ? failed("voice player", "neither ffplay nor afplay is on PATH", "install ffmpeg (brew install ffmpeg), which brings ffplay")
    : ok("voice player", `replies are played by ${player}`);
}
