#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the command table's test reads this declaration only from a line comment
// command: onboard:herdr-check -- run onboard's herdr step on a scratch machine that has no herdr, against the pinned release, and read doctor's herdr rows there, on any host, touching only the directory it is given
/**
 * `atomaut onboard:herdr-check <dir>`: put the pinned herdr on a scratch machine and say what onboard and doctor saw there (HEY-19).
 *
 * A11-223's After-merge check ("a fresh onboard on a machine with no herdr ends with doctor all ok") cannot be run on the agents host, which already has herdr and which a verifier run may change nothing of. This
 * runs onboard's REAL herdr step (`herdrStep`, the first step `onboard()` takes) on a machine that has none, then reads doctor's `herdr` and `herdr version` rows (`herdrRows`, the functions `atomaut doctor` uses) against
 * the install it made. The machine is `<dir>/machine`: its HOME, and a PATH of two folders inside it and nothing else, so the host's own herdr, which `process.env.PATH` holds, cannot satisfy `which("herdr")` and hide the install.
 * The install is the real one: `https://herdr.dev/latest.json`, the pinned entry, checked against its SHA-256, placed at `<dir>/machine/.local/bin/herdr`. It writes only in `<dir>`, and starts no service and no pane.
 *
 * It prints, in order, onboard's own lines (`✓ Installed herdr v0.9.3` and its `at …` line), what `<dir>/machine/.local/bin/herdr --version` prints, and doctor's two rows. Exit 0 when herdr was installed and both rows are ok.
 * Exit 1 when the step refused (onboard's `✗ herdr was not installed: <why>` and the hand command, and no rows) or a row is not ok. Exit 2 for no directory, more than one, or a directory that is not empty: a herdr left in it
 * would make onboard skip the install and print no `Installed` line.
 */
import { existsSync, mkdirSync, readdirSync, realpathSync, statSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "../../lib/cli-flags.ts";
import { herdrRows } from "../doctor/rows/herdr-rows.ts";
import { report } from "../doctor/report.ts";
import type { Check } from "../doctor/rows/check-row.ts";
import { herdrInstallDirectory, installHerdr, realHerdrInstallDependencies, TOOL_HERDR_VERSION } from "./herdr-install.ts";
import type { HerdrInstallDependencies } from "./herdr-install.types.ts";
import { herdrVersionOf } from "./herdr-program.ts";
import { herdrStep, whichOn } from "../onboard.ts";
import { runProgram } from "../programs/plugin-install.ts";

/** What a run says: the exit code, the text for standard output, and, for a failure, the one line for standard error. */
export type ScratchResult = Readonly<{ code: 0 | 1 | 2; out: string; err?: string }>;

/** What a test replaces: the download the install reads the manifest and the binary with (the real one reaches herdr.dev and GitHub). */
export type ScratchSeams = Readonly<{ download?: HerdrInstallDependencies["download"] }>;

/** The scratch machine under `<dir>`: its home, its PATH and the program environment of a child run on it. */
type Machine = Readonly<{ home: string; path: string; env: Readonly<{ PATH: string }> }>;

const USAGE = "usage: atomaut onboard:herdr-check <dir>  (a directory that is absent or empty)";

/** Whether `argv` is exactly one directory name and no flag. */
const isOneDirectory = (argv: readonly string[]): boolean => argv.length === 1 && argv[0] !== "" && !argv[0].startsWith("-");

/**
 * Runs the check in `argv[0]`.
 * @param argv the command line after the command's name: one directory
 * @param seams what a test replaces
 * @returns what to print and the exit code, and never throws for a refusal
 */
export async function main(argv: readonly string[], seams: ScratchSeams = {}): Promise<ScratchResult> {
  if (!isOneDirectory(argv)) return { code: 2, out: "", err: USAGE };
  const dir = resolve(argv[0]);
  const occupied = occupiedReason(dir);
  if (occupied !== null) return { code: 2, out: "", err: `onboard:herdr-check: ${occupied}` };
  return await checkedOn(machineIn(dir), seams);
}

/** Why `dir` cannot be the scratch machine's directory, or null when it is absent or an empty directory without the PATH separator in its name. */
function occupiedReason(dir: string): string | null {
  if (dir.includes(delimiter)) return `${dir} holds the PATH separator "${delimiter}", which would split the scratch machine's PATH: name another directory`;
  if (!existsSync(dir)) return null;
  if (!statSync(dir).isDirectory()) return `${dir} is not a directory`;
  return readdirSync(dir).length === 0 ? null : `${dir} is not empty: a herdr left in it would make the install a no-op, so name an absent or empty directory`;
}

/** The machine inside `dir`: HOME at `<dir>/machine`, and a PATH of its `bin` (which holds nothing) and `.local/bin` (where herdr's install dir is, with `HERDR_INSTALL_DIR` unset). */
function machineIn(dir: string): Machine {
  const home = join(dir, "machine");
  const path = [join(home, "bin"), join(home, ".local", "bin")].join(delimiter);
  return { home, path, env: { PATH: path } };
}

/**
 * Runs onboard's herdr step on `machine`, then reads what it left.
 * @param machine the scratch machine
 * @param seams what a test replaces
 */
async function checkedOn(machine: Machine, seams: ScratchSeams): Promise<ScratchResult> {
  mkdirSync(machine.home, { recursive: true });
  const lines: string[] = [];
  const installs: string[] = [];
  const stopped = await stoppedBy(stepDeps(machine, installOn(machine, seams, installs), lines));
  if (stopped !== null) return failedStep(stopped.error, lines);
  return installs.length === 0 ? { code: 1, out: lines.join("\n"), err: "onboard:herdr-check: onboard's herdr step installed nothing, so there is no install to read" } : readInstall(machine, lines);
}

/** Runs onboard's herdr step over `deps`. @returns what it threw, or null when it ended */
async function stoppedBy(deps: StepDeps): Promise<{ error: unknown } | null> {
  try {
    await herdrStep(deps, { color: false, verbose: true });
    return null;
  } catch (error) {
    return { error };
  }
}

/** The deps of onboard's herdr step. */
type StepDeps = Parameters<typeof herdrStep>[0];

/** Stands in for `putOnPath`, which edits shell files: the scratch install dir is on PATH from the start, so the step never gets here. */
const putOnPathRefused = (): never => { throw new Error("putOnPath must not be reached: the scratch install dir is on PATH from the start"); };

/**
 * The deps of onboard's herdr step on `machine`: its PATH and HOME, and the real pinned install into it.
 * @param machine the scratch machine
 * @param install puts the pinned herdr into the machine
 * @param lines where each line the step says is collected
 */
function stepDeps(machine: Machine, install: StepDeps["installHerdr"], lines: string[]): StepDeps {
  return {
    which: (name) => whichOn(name, machine.env), exists: existsSync, env: machine.env, home: machine.home, platform: process.platform, arch: process.arch,
    installHerdr: install, putOnPath: putOnPathRefused, out: { log: (text: string) => { lines.push(text); } },
  };
}

/**
 * The install of the pinned herdr into `machine`.
 * @param machine the scratch machine
 * @param seams what a test replaces
 * @param installs the paths the install placed, each added as it is placed
 */
function installOn(machine: Machine, seams: ScratchSeams, installs: string[]): () => Promise<{ path: string; version: string }> {
  const real = realHerdrInstallDependencies({ home: machine.home, env: machine.env, platform: process.platform, arch: process.arch });
  const deps: HerdrInstallDependencies = { ...real, download: seams.download ?? real.download, versionOf: (path) => versionOn(machine, path) };
  return async () => {
    const placed = await installHerdr(deps);
    installs.push(placed.path);
    return placed;
  };
}

/** Each `HERDR_*` variable of this process set to undefined, so a child run with it has none. */
const withoutHerdrVariables = (): Record<string, undefined> => Object.fromEntries(Object.keys(process.env).filter((name) => name.startsWith("HERDR_")).map((name) => [name, undefined]));

/**
 * What `path --version` prints on `machine`, or null when it cannot run: its PATH, HOME and XDG folders are the machine's and none of the host's `HERDR_*` variables (a socket, an install dir) reach it, so whatever it writes lands inside `<dir>`.
 * @param machine the scratch machine
 * @param path the program to run
 */
function versionOn(machine: Machine, path: string): string | null {
  const own = { ...withoutHerdrVariables(), PATH: machine.path, HOME: machine.home, XDG_CONFIG_HOME: join(machine.home, ".config"), XDG_DATA_HOME: join(machine.home, ".local", "share"), XDG_STATE_HOME: join(machine.home, ".local", "state"), XDG_CACHE_HOME: join(machine.home, ".cache") };
  const result = runProgram(path, ["--version"], own);
  return result.status === 0 ? result.stdout : null;
}

/**
 * The result of a herdr step that threw: exit 1 with what the step said, and its message. Onboard's refusal has said why in `lines` already, with the hand command, and prints no rows.
 * @param error what the step threw
 * @param lines what the step said before it stopped
 */
function failedStep(error: unknown, lines: readonly string[]): ScratchResult {
  return { code: 1, out: lines.join("\n"), err: `onboard:herdr-check: ${error instanceof Error ? error.message : String(error)}` };
}

/**
 * The lines after the install: what the scratch binary prints, and doctor's rows read on the machine. Exit 0 only when both rows are ok and the binary prints the pin.
 * @param machine the scratch machine, with herdr installed
 * @param lines what onboard's step said
 */
function readInstall(machine: Machine, lines: readonly string[]): ScratchResult {
  const binary = join(herdrInstallDirectory(machine.env, machine.home), "herdr");
  const ran = versionOn(machine, binary);
  const printed = (ran ?? "").trim();
  const rows = herdrRows({ which: (name) => whichOn(name, machine.env), herdrVersion: () => ran, platform: process.platform, arch: process.arch, env: machine.env });
  const out = [...lines, `${binary} --version prints: ${printed === "" ? "nothing" : printed}`, report(rows)].join("\n");
  const problem = problemWith(printed, rows);
  return problem === null ? { code: 0, out } : { code: 1, out, err: `onboard:herdr-check: ${problem}` };
}

/**
 * What is wrong with the install, or null: the binary prints another version than the pin, or a doctor row is not ok. A warning row is not ok here: it says the version is not the pin.
 * @param printed what the scratch binary printed for `--version`, trimmed
 * @param rows doctor's herdr rows read on the machine
 */
function problemWith(printed: string, rows: readonly Check[]): string | null {
  if (herdrVersionOf(printed) !== TOOL_HERDR_VERSION) return `the scratch herdr prints ${printed === "" ? "nothing" : `"${printed}"`}, not herdr ${TOOL_HERDR_VERSION}`;
  const notOk = rows.filter(({ ok, warning }) => !ok || warning === true);
  if (rows.length !== 2 || notOk.length > 0) return `doctor's herdr rows are not ok: ${(notOk.length > 0 ? notOk.map(({ name }) => name) : ["a row is missing"]).join(", ")}`;
  return null;
}

/** Prints the command's `result` and sets its exit code. */
function print(result: ScratchResult): void {
  if (result.out !== "") process.stdout.write(`${result.out}\n`);
  if (result.err !== undefined) process.stderr.write(`${result.err}\n`);
  process.exitCode = result.code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  refuseUnknownFlags([], { entry: import.meta.url, command: "atomaut onboard:herdr-check" });
  print(await main(process.argv.slice(2)));
}
