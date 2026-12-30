#!/usr/bin/env node
// @ts-check
/**
 * module: `atomaut voice:enrol [--device <name>] [--state-dir <dir>] [--helper]` enrols the voice the voice listener hears when messaging.voiceprint is "on": it shows lines to read, records them
 * for a minute from the microphone (default: the one System Settings picks), and keeps the voiceprint made of them in the state directory (default: `$ATOMAUT_STATE_DIR`, which
 * `atomaut voice:enrol` sets to the host's, since a plugin imports core's types only and reads no host file; run by hand with neither, it refuses). The recording
 * stays in memory and is never written; only the voiceprint is. The embedding model is downloaded once, from k2-fsa's release, and checked against its pinned digest. Stop the listener
 * first (`atomaut stop listener`), or its replies are recorded too. `--helper` records through the voice helper, as a listener with `capture: "helper"` hears: its echo
 * cancelling changes a voice, so a voiceprint made from the bare microphone scores that listener's person lower. It lives in the plugin (A11-160): it is all voice, and the command table (`src/commands.ts`) names it by its path.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";

import { voiceHelperOf } from "../index.ts";
import { captureFrames } from "../listening/capture.ts";
import { SAMPLE_RATE } from "../listening/levels.ts";
import { realProcesses, realSleep } from "../seams.ts";
import { ENROL_LINES, ENROL_SECONDS, enrolmentOf, enrolSourceOf, recordingOf, segmentsOf } from "./enrol.ts";
import type { Recorders } from "./enrol.types.ts";
import type { EnrolWhere } from "./enrol-command.types.ts";
import { isPinnedModel, modelPath, sherpaEmbed, VOICEPRINT_MODEL, voiceprintPath, writeVoiceprint } from "./voiceprint.ts";

const REFUSED = 2;
const FLAGS = new Set(["--device", "--state-dir"]);
const SWITCHES = new Set(["--helper"]);

/** Reads `commandArguments`, enrols, and sets the exit code: 0 when a voiceprint was kept, 1 when enrolment failed, and `REFUSED` for `args` the command does not read. */
async function runCommand(commandArguments: string[]): Promise<void> {
  const unknown = commandArguments.filter((argument, at) => argument.startsWith("-") && !FLAGS.has(argument) && !SWITCHES.has(argument) && !FLAGS.has(commandArguments[at - 1] ?? ""));
  if (unknown.length > 0) return refuse(`atomaut voice:enrol: ${unknown[0]} is not a flag this command reads`);
  const stateDirectory = flagOf(commandArguments, "--state-dir") ?? process.env.ATOMAUT_STATE_DIR;
  if (!stateDirectory) return refuse("atomaut voice:enrol: no state directory to keep the voiceprint in: give --state-dir <dir>, or set ATOMAUT_STATE_DIR");
  return enrolOrSayWhy({ source: enrolSourceOf(commandArguments, stateDirectory), stateDir: stateDirectory, recorders: RECORDERS });
}

/** Enrols from `where`, and says why when it cannot, with exit code 1. */
async function enrolOrSayWhy(where: EnrolWhere): Promise<void> {
  try {
    await enrol(where);
  } catch (error) {
    console.error(Error.isError(error) ? error.message : String(error));
    process.exitCode = 1;
  }
}

/** Records the person reading {@link ENROL_LINES} from `source` with `recorders`, and keeps their voiceprint in `stateDirectory`. */
async function enrol({ source, stateDir: stateDirectory, recorders }: EnrolWhere): Promise<void> {
  await ensureModel(modelPath(stateDirectory));
  console.log(`Recording for ${ENROL_SECONDS} seconds now. Read each line, pausing a second between them:\n\n${ENROL_LINES.join("\n")}\n`);
  const enrolment = enrolmentOf(segmentsOf(await recordingOf(source, recorders)), sherpaEmbed(modelPath(stateDirectory)));
  writeVoiceprint(stateDirectory, enrolment.embedding, "helper" in source ? "helper" : "ffmpeg");
  console.log(`Kept your voiceprint in ${voiceprintPath(stateDirectory)}, from ${enrolment.used} of ${enrolment.sentences} sentences.`);
  console.log(`Each thing you said scored: ${enrolment.scores.map((score) => score.toFixed(2)).join(" ")} (0.35 or more is heard).`);
}

/** Downloads the pinned model to `path` unless it is there, written whole or not at all. THROWS when what was downloaded is not the pinned model. */
async function ensureModel(path: string): Promise<void> {
  if (existsSync(path) && isPinnedModel(readFileSync(path))) return;
  console.log(`Downloading the voice model ${VOICEPRINT_MODEL.file} (27 MB) once...`);
  const response = await fetch(VOICEPRINT_MODEL.url);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!isPinnedModel(bytes)) throw new Error(`voice: the download of ${VOICEPRINT_MODEL.url} is not the pinned model, so it was not kept`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.partial`, bytes);
  renameSync(`${path}.partial`, path);
}

/** {@link ENROL_SECONDS} of the microphone `device`, 16 kHz mono, held in memory. */
function recorded(device: string): Promise<Int16Array> {
  const commandArguments = ["-loglevel", "error", "-f", "avfoundation", "-i", `:${device}`, "-t", String(ENROL_SECONDS), "-ar", String(SAMPLE_RATE), "-ac", "1", "-f", "s16le", "pipe:1"];
  const ffmpeg = spawn("ffmpeg", commandArguments, { stdio: ["ignore", "pipe", "inherit"] });
  const chunks: Buffer[] = [];
  ffmpeg.stdout.on("data", (chunk: Buffer) => { chunks.push(chunk); });
  return new Promise((resolve, reject) => {
    ffmpeg.on("error", reject);
    ffmpeg.on("close", () => resolve(samplesOf(Buffer.concat(chunks))));
  });
}

/** The real recorders: ffmpeg for a microphone, and the voice helper, echo cancelled, as the listener's capture runs it. */
const RECORDERS: Recorders = {
  device: (device) => recorded(device),
  helper: (stateDirectory, signal) => captureFrames({
    device: "default", processes: realProcesses, sleep: realSleep, log: (line) => console.error(line), signal,
    helper: voiceHelperOf({ env: process.env, stateDir: stateDirectory, mode: (path) => (existsSync(path) ? 0 : null) }),
  }),
};

/** The 16-bit samples in `bytes`, copied so they are aligned. */
function samplesOf(bytes: Buffer): Int16Array {
  const copied = new Uint8Array(bytes);
  return new Int16Array(copied.buffer, copied.byteOffset, Math.floor(copied.byteLength / 2));
}

/** The value after `flag` in `commandArguments`, if it is there. */
function flagOf(commandArguments: string[], flag: string): string | undefined {
  return commandArguments.includes(flag) ? commandArguments[commandArguments.indexOf(flag) + 1] : undefined;
}

/** Says `message` on standard error and sets the exit code to `REFUSED`. */
function refuse(message: string): void {
  console.error(message);
  process.exitCode = REFUSED;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await runCommand(process.argv.slice(2));
