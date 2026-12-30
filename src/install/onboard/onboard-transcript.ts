// @ts-check
/**
 * `atomaut onboard:transcript <dir>`: write what `atomaut onboard` shows a person, from its first line to its last, as `<dir>/onboard-linux.txt` and `<dir>/onboard-macos.txt` (HEY-18).
 *
 * A11-222's After-merge check ("re-running onboard on the laptop reads cleanly from start to finish") needs a transcript, and no run can look at a terminal on the laptop or set a machine up to see one. This drives the REAL
 * `onboard()` twice, once as `linux` on `x64` and once as `darwin` on `arm64`, in a scratch world: the real prompts (`clackPrompts`) are fed the bytes a terminal sends and drawn on a `Screen`, the plugins' own steps print their
 * own wording, and everything machine-wide is a stand-in inside `OnboardDependencies` (the Keychain is a map, Linear is a stubbed `fetch`, `exec` and `run` answer from memory, the services are reported as started), so NO program is spawned
 * and nothing outside `<dir>` and a temporary home that is removed afterwards is written. It is the flow `onboard.test.ts` ("A11-222: the whole flow reads as a setup wizard") drives, written again here because a shipped file
 * cannot import a test file. A transcript shows wording, order and ending only: not the macOS prompt for the Keychain, launchd, or a real Linear key (the key is the fixed, visibly fake `FAKE_KEY`).
 *
 * Exit 0 prints the two paths, one per line. Exit 1 says why a flow failed, with the screen so far. Exit 2 is for a missing directory or more than one.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { refuseUnknownFlags } from "../../lib/cli-flags.ts";
import type { OnboardDependencies, OnboardOptions } from "../onboard.ts";
import type { Flow, FlowParts, Machine, TranscriptFailure, TranscriptResult, World } from "./onboard-transcript.types.ts";
import { converse, newTerminal } from "./onboard-transcript/person-at-terminal.ts";
import { sceneOf } from "./onboard-transcript/scratch-machine.ts";

/** The two platforms, with the file each writes and the machine each stands for: the agents host (Linux, x86_64) and the chairman's Mac (macOS, arm64), the two machines A11-222 is about. */
const PLATFORMS = [
  { platform: "linux", arch: "x64", file: "onboard-linux.txt" },
  { platform: "darwin", arch: "arm64", file: "onboard-macos.txt" },
] as const;

const USAGE = "usage: atomaut onboard:transcript <dir>";

const OPTIONS: OnboardOptions = { repos: [], keychain: undefined, keyFile: undefined, profile: undefined, start: true, terminal: true, autoUpdate: true, updateChannel: undefined, verbose: false };

/** Whether `error` is a flow that did not reach its end, and so carries the screen so far. */
export const isTranscriptFailure = (error: unknown): error is TranscriptFailure => Error.isError(error) && typeof (error as Partial<TranscriptFailure>).screen === "string";

/** The command as it is started: refuses a flag it does not know, runs `main` on the words of `argv` after the program, and prints what it says. */
export async function cli(argv: readonly string[] = process.argv): Promise<void> {
  refuseUnknownFlags([], { entry: new URL("../../commands/install/onboard/onboard-transcript-cli.ts", import.meta.url).href, command: "atomaut onboard:transcript" });
  print(await main(argv.slice(2)));
}

/** Print the command's `result`, and set its exit code. */
function print(result: TranscriptResult): void {
  (result.refused ? process.stderr : process.stdout).write(`${result.out}\n`);
  process.exitCode = result.code;
}

/** Run the command on its arguments `argv`: one directory, and nothing else. */
export async function main(argv: readonly string[]): Promise<TranscriptResult> {
  const [directory = ""] = argv;
  return directory !== "" && argv.length === 1 && !directory.startsWith("-") ? await writtenInto(directory) : { code: 2, out: USAGE, refused: true };
}

/**
 * Writes both transcripts into `directory`, and says where, or why not.
 * @param directory the directory the transcripts are written into
 */
async function writtenInto(directory: string): Promise<TranscriptResult> {
  try {
    const written = await writeOnboardTranscripts(directory);
    return { code: 0, out: written.join("\n") };
  } catch (error) {
    return { code: 1, out: failureText(error), refused: true };
  }
}

/** What the command says of the `error` that stopped it: the reason, and the screen so far when a flow was the one that failed. */
function failureText(error: unknown): string {
  const screen = isTranscriptFailure(error) ? `\n\nthe screen so far:\n${error.screen}` : "";
  return `onboard:transcript: ${Error.isError(error) ? error.message : String(error)}${screen}`;
}

/**
 * Writes both transcripts into `directory` (made when absent), replacing the two files there and touching nothing else. Nothing is written when a flow fails.
 * @param directory the directory the two transcripts are written into
 * @returns the two absolute paths, Linux first
 */
export async function writeOnboardTranscripts(directory: string): Promise<string[]> {
  const texts: string[] = [];
  for (const platform of PLATFORMS) texts.push(await transcriptOf(platform));
  mkdirSync(directory, { recursive: true });
  return PLATFORMS.map(({ file }, index) => writeTranscript(join(resolve(directory), file), texts[index]));
}

/** Writes `text` at `path`. @returns `path` */
function writeTranscript(path: string, text: string): string {
  writeFileSync(path, text);
  return path;
}

/**
 * The text of onboard's flow as `machine` (its platform and CPU), from its first line to its last, with `over` laid over the scratch world's deps (a test's seam). THROWS `TranscriptFailure` when the flow throws or a question
 * is not drawn in time. Its scratch home is removed in every case.
 */
export async function transcriptOf(machine: Machine, over: Partial<OnboardDependencies> = {}): Promise<string> {
  const home = mkdtempSync(join(tmpdir(), "atomaut-onboard-transcript-"));
  let isOpen = true;
  try {
    return await recordFlow({ ...machine, home, open: () => isOpen }, over);
  } finally {
    isOpen = false;
    rmSync(home, { recursive: true, force: true });
  }
}

/** Runs `onboard()` on the scratch `world`, answers what it asks, and reads the screen. `over` replaces some of its deps. */
async function recordFlow(world: World, over: Partial<OnboardDependencies>): Promise<string> {
  const parts = await loadFlow();
  const terminal = newTerminal(parts.clackPrompts);
  try {
    return await converse(terminal, startFlow(parts.onboard, { ...sceneOf(world, terminal), ...over }));
  } finally {
    terminal.input.destroy();
  }
}

/**
 * `onboard` and the real prompts, loaded now and not at the top of the file, with TERM as a terminal that draws Unicode has it: `@clack/prompts` picks its glyphs from TERM once, as it loads, and a Linux console's
 * TERM would draw `o` where every other terminal draws `◇`, so the transcripts would differ with the host that wrote them. TERM is put back afterwards.
 */
async function loadFlow(): Promise<FlowParts> {
  const saved = process.env.TERM;
  try {
    process.env.TERM = "xterm-256color";
    return await importFlowParts();
  } finally {
    if (saved === undefined) delete process.env.TERM;
    else process.env.TERM = saved;
  }
}

/** Imports `onboard` and the real prompts, as they are now that TERM is set. */
async function importFlowParts(): Promise<FlowParts> {
  const onboardModule = await import("../onboard.ts");
  const promptsModule = await import("../prompts/prompts.ts");
  return { onboard: onboardModule.onboard, clackPrompts: promptsModule.clackPrompts };
}

/**
 * Starts the `onboard` flow with `dependencies`, as a person at a terminal runs it.
 * @param onboard the flow's entry point
 * @param dependencies the dependencies the flow runs with
 */
function startFlow(onboard: FlowParts["onboard"], dependencies: OnboardDependencies): Flow {
  let isEnded = false;
  let failure: unknown;
  void onboard(OPTIONS, dependencies).then(() => { isEnded = true; }, (error: unknown) => { isEnded = true; failure = error; });
  return { ended: () => isEnded, failure: () => failure };
}
