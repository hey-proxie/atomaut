#!/usr/bin/env node
// @ts-check
/**
 * module: `agent-org voice:enrol [--device <name>] [--state-dir <dir>] [--helper]` enrols the voice the voice listener hears when messaging.voiceprint is "on": it shows lines to read, records them
 * for a minute from the microphone (default: the one System Settings picks), and keeps the voiceprint made of them in the state directory (default: ~/.local/state/agent-org). The recording
 * stays in memory and is never written; only the voiceprint is. The embedding model is downloaded once, from k2-fsa's release, and checked against its pinned digest. Stop the listener
 * first (`agent-org stop listener`), or its replies are recorded too. `--helper` records through the voice helper, as a listener with `capture: "helper"` hears: its echo
 * cancelling changes a voice, so a voiceprint made from the bare microphone scores that listener's person lower. It lives in the plugin (A11-160): it is all voice, and the command table (`src/commands.ts`) names it by its path.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { captureFrames } from "./capture.ts";
import { ENROL_LINES, ENROL_SECONDS, enrolmentOf, segmentsOf } from "./enrol.ts";
import { voiceHelperOf } from "./index.ts";
import { realProcesses, realSleep } from "./seams.ts";
import { SAMPLE_RATE } from "./levels.ts";
import { isPinnedModel, modelPath, sherpaEmbed, VOICEPRINT_MODEL, voiceprintPath, writeVoiceprint } from "./voiceprint.ts";

const REFUSED = 2;
const FLAGS = new Set(["--device", "--state-dir"]);
const SWITCHES = new Set(["--helper"]);

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await runCommand(process.argv.slice(2));

/** Reads `args`, enrols, and sets the exit code: 0 when a voiceprint was kept, 1 when enrolment failed, and `REFUSED` for `args` the command does not read. */
async function runCommand(args: string[]): Promise<void> {
  const unknown = args.filter((arg, at) => arg.startsWith("-") && !FLAGS.has(arg) && !SWITCHES.has(arg) && !FLAGS.has(args[at - 1] ?? ""));
  if (unknown.length > 0) return refuse(`agent-org voice:enrol: ${unknown[0]} is not a flag this command reads`);
  const stateDir = flagOf(args, "--state-dir") ?? join(homedir(), ".local", "state", "agent-org");
  const source: Source = args.includes("--helper") ? { helper: stateDir } : { device: flagOf(args, "--device") ?? "default" };
  return enrolOrSayWhy({ source, stateDir });
}

/** Where the recording comes from: a microphone through ffmpeg, or the voice helper whose socket is in the state directory `helper`. */
type Source = Readonly<{ device: string } | { helper: string }>;

/** Enrols from `where`, and says why when it cannot, with exit code 1. */
async function enrolOrSayWhy(where: Readonly<{ source: Source; stateDir: string }>): Promise<void> {
  try {
    await enrol(where);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

/** Records the person reading {@link ENROL_LINES} from `source`, and keeps their voiceprint in `stateDir`. */
async function enrol({ source, stateDir }: Readonly<{ source: Source; stateDir: string }>): Promise<void> {
  await ensureModel(modelPath(stateDir));
  console.log(`Recording for ${ENROL_SECONDS} seconds now. Read each line, pausing a second between them:\n\n${ENROL_LINES.join("\n")}\n`);
  const recording = "helper" in source ? await recordedThroughHelper(source.helper) : await recorded(source.device);
  const enrolment = enrolmentOf(segmentsOf(recording), sherpaEmbed(modelPath(stateDir)));
  writeVoiceprint(stateDir, enrolment.embedding);
  console.log(`Kept your voiceprint in ${voiceprintPath(stateDir)}, from ${enrolment.used} of ${enrolment.sentences} sentences.`);
  console.log(`Each thing you said scored: ${enrolment.scores.map((score) => score.toFixed(2)).join(" ")} (0.35 or more is heard).`);
}

/** Downloads the pinned model to `path` unless it is there, written whole or not at all. THROWS when what was downloaded is not the pinned model. */
async function ensureModel(path: string): Promise<void> {
  if (existsSync(path) && isPinnedModel(readFileSync(path))) return;
  console.log(`Downloading the voice model ${VOICEPRINT_MODEL.file} (27 MB) once...`);
  const bytes = new Uint8Array(await (await fetch(VOICEPRINT_MODEL.url)).arrayBuffer());
  if (!isPinnedModel(bytes)) throw new Error(`voice: the download of ${VOICEPRINT_MODEL.url} is not the pinned model, so it was not kept`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.partial`, bytes);
  renameSync(`${path}.partial`, path);
}

/** {@link ENROL_SECONDS} of the microphone `device`, 16 kHz mono, held in memory. */
function recorded(device: string): Promise<Int16Array> {
  const args = ["-loglevel", "error", "-f", "avfoundation", "-i", `:${device}`, "-t", String(ENROL_SECONDS), "-ar", String(SAMPLE_RATE), "-ac", "1", "-f", "s16le", "pipe:1"];
  const ffmpeg = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "inherit"] });
  const chunks: Buffer[] = [];
  ffmpeg.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
  return new Promise((resolve, reject) => {
    ffmpeg.on("error", reject);
    ffmpeg.on("close", () => resolve(samplesOf(Buffer.concat(chunks))));
  });
}

/** {@link ENROL_SECONDS} of what the voice helper whose socket is in `stateDir` hears, echo cancelled, held in memory. */
async function recordedThroughHelper(stateDir: string): Promise<Int16Array> {
  const controller = new AbortController();
  const helper = voiceHelperOf({ env: process.env, stateDir, mode: (path) => (existsSync(path) ? 0 : null) });
  const frames: Int16Array[] = [];
  const capture = captureFrames({ device: "default", processes: realProcesses, sleep: realSleep, log: (line) => console.error(line), signal: controller.signal, helper });
  for await (const frame of capture) {
    frames.push(frame);
    if (frames.length * frame.length >= ENROL_SECONDS * SAMPLE_RATE) controller.abort();
  }
  return joined(frames);
}

/** `frames`, one after another. */
function joined(frames: readonly Int16Array[]): Int16Array {
  const all = new Int16Array(frames.reduce((sum, frame) => sum + frame.length, 0));
  frames.reduce((at, frame) => { all.set(frame, at); return at + frame.length; }, 0);
  return all;
}

/** The 16-bit samples in `bytes`, copied so they are aligned. */
function samplesOf(bytes: Buffer): Int16Array {
  return new Int16Array(new Uint8Array(bytes).buffer, 0, Math.floor(bytes.length / 2));
}

/** The value after `flag` in `args`, if it is there. */
function flagOf(args: string[], flag: string): string | undefined {
  return args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
}

/** Says `message` on standard error and sets the exit code to `REFUSED`. */
function refuse(message: string): void {
  console.error(message);
  process.exitCode = REFUSED;
}
