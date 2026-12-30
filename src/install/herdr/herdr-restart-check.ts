// @ts-check
/**
 * `atomaut herdr:restart-check <dir>`: restart a scratch herdr under two stand-in runs, run the board's own restart pass over them, and write what it saw into `<dir>` (HEY-32).
 *
 * A11-279's After-merge check asked for a deliberate restart of the host's herdr with live runs. A verifier run cannot do that: it lives in `atomaut-herdr.service`'s own cgroup, so the restart ends it and every
 * live run. This starts a herdr of its own in a transient user unit, with its HOME and XDG folders in a temporary directory, and restarts that unit instead. Only the outside is scratch: the pass is
 * `readRestart` and `resumeAfterRestart` over a real pool context, and the card and log lines are the ones the board writes.
 *
 * A STAND-IN is a shell script named `claude`, because herdr lists a pane as an agent only for a program it knows. It shows the screen of an interrupted session, keeps every line it is sent in `prompts.txt`, and writes
 * no outcome. It reports to herdr the command that resumes it, `env KEY=value … <stand-in> --resume <id>`: herdr 0.9.3 restores a pane from that command and not from the `--env` the pane was opened with, so
 * without the variables on the command the pass would start the run again instead of prompting it.
 *
 * It writes `runs.json` (each run before and after), `cards.txt`, `log.txt`, `serve-status.txt` (`tailscale serve status`, only read, and only on a host whose exposure serves) and `summary.txt`, and prints the summary and then `<dir>`.
 * Exit 0 when the pass saw a herdr restart and each run was sent the prompt once, with its card line and one log line. Exit 1 otherwise, with the reason on stderr. Exit 2 for no directory, more than one,
 * one that is not empty, or one that cannot be written. The serve status is reported and does not decide the exit code.
 *
 * WHICH SERVES TO EXPECT IS THE HOST'S EXPOSURE'S TO SAY (HEY-243), not the presence of a `tailscale` program: its `ports()` names the page's port and the terminals', or is null for a host that serves on loopback only,
 * where no `tailscale` is run and the report says that no serve is expected. An exposure that cannot be read is reported with its reason. In each case the serve line is a report and never the verdict.
 *
 * NOTHING OF THE HOST'S HERDR IS CHANGED: `herdr-restart-scratch.ts` says how the scratch one is kept apart from it. SIGINT, SIGTERM and SIGHUP end the check, which then takes its unit and temporary directory with it.
 * A process killed outright leaves the unit to its own time limit, and the temporary directory where it is.
 */
import { accessSync, constants, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { resolve } from "node:path";

import { whichOn } from "../onboard.ts";
import { directoryOf } from "../shell-command/directory-command.ts";
import type { ScratchCheck } from "./herdr-restart-check.types.ts";
import { COMMAND, messageOf } from "./herdr-restart-check/command-words.ts";
import { failedCheck, report } from "./herdr-restart-check/evidence.ts";
import { observe } from "./herdr-restart-check/observation.ts";
import { expectedServes, serveStatusInto } from "./herdr-restart-check/serve-report.ts";
import type { Expected } from "./herdr-restart-check/serve-report.types.ts";
import { prepare, scratchIn, startUnit, stopUnit } from "./herdr-restart-scratch.ts";
import type { RestartCheckSeams, Scratch } from "./herdr-restart-scratch.types.ts";
import type { ScratchResult } from "./herdr-scratch.types.ts";

const USAGE = `usage: atomaut ${COMMAND} <dir>  (a directory that is absent or empty)`;

/**
 * Runs the check, writing into the directory `argv` names.
 * @param argv the command line after the command's name: one directory
 * @param seams what a test replaces
 * @returns what to print and the exit code
 */
export async function main(argv: string[], seams: RestartCheckSeams = {}): Promise<ScratchResult> {
  const named = directoryOf(argv);
  if (named === null || named === "") return { code: 2, out: "", err: USAGE };
  const directory = resolve(named);
  const refused = refusalOf(directory);
  if (refused !== null) return { code: 2, out: "", err: `${COMMAND}: ${refused}` };
  const herdrPath = whichOn("herdr", seams.env ?? process.env);
  return herdrPath === null ? notStarted("herdr is not on PATH") : await checkedIn(directory, herdrPath, seams);
}

/** Why `directory` cannot hold the evidence, or null once it is there and empty. */
function refusalOf(directory: string): string | null {
  try {
    return madeEmpty(directory);
  } catch (error) {
    return `cannot write into ${directory}: ${messageOf(error)}`;
  }
}

/** Makes `directory`, and throws when it cannot be made or written into. @returns why it is not an empty directory, or null */
function madeEmpty(directory: string): string | null {
  if (existsSync(directory) && !statSync(directory).isDirectory()) return `${directory} is not a directory`;
  mkdirSync(directory, { recursive: true });
  accessSync(directory, constants.W_OK | constants.X_OK);
  return readdirSync(directory).length === 0 ? null : `${directory} is not empty: name an absent or empty directory`;
}

/** The result of a check whose scratch herdr never started, with `why`. */
const notStarted = (why: string): ScratchResult => ({ code: 1, out: "no run was resumed", err: `scratch herdr was not started: ${why}` });

/**
 * Makes the scratch herdr, checks it into `directory`, and removes its temporary directory however the check went.
 * @param directory where the evidence goes
 * @param herdrPath the herdr program
 * @param seams what a test replaces
 */
async function checkedIn(directory: string, herdrPath: string, seams: RestartCheckSeams): Promise<ScratchResult> {
  const expected = await expectedServes(seams);
  const scratch = scratchIn(herdrPath, seams);
  try {
    return await startedAndChecked(directory, scratch, expected);
  } finally {
    rmSync(scratch.tmp, { recursive: true, force: true });
  }
}

/** Starts the herdr of `scratch`, checks it into `directory` with what is `expected` of the serves, and stops its unit. */
async function startedAndChecked(directory: string, scratch: Scratch, expected: Expected): Promise<ScratchResult> {
  prepare(scratch);
  const refused = await startUnit(scratch);
  return refused === null ? await stoppingAfter(scratch, () => checkStarted(directory, scratch, expected)) : await abandoned(scratch, refused);
}

/** Stops the unit of `scratch` all the same, as `systemd-run` can give up on a unit systemd has taken, and says why it was `refused`. */
async function abandoned(scratch: Scratch, refused: string): Promise<ScratchResult> {
  await stopUnit(scratch);
  return notStarted(refused);
}

/** Runs `check`, then stops the unit of `scratch` however it ended. A unit that would not stop fails the check. */
async function stoppingAfter(scratch: Scratch, check: ScratchCheck): Promise<ScratchResult> {
  const result = await checkOrBroken(check);
  const stopRefusal = await stopUnit(scratch);
  return stopRefusal === "" ? result : leftRunning(result, `${COMMAND}: the scratch unit ${scratch.unit} was not stopped: ${stopRefusal}`);
}

/** The result of `check`, or of the failure it broke with. */
async function checkOrBroken(check: ScratchCheck): Promise<ScratchResult> {
  try {
    return await check();
  } catch (error) {
    return brokenCheck(error);
  }
}

/** The result of a check that `error` broke. */
const brokenCheck = (error: unknown): ScratchResult => ({ code: 1, out: "", err: `${COMMAND}: ${messageOf(error)}` });

/** `result` as a failure that also says `left`. */
const leftRunning = (result: ScratchResult, left: string): ScratchResult => ({ ...result, code: 1, err: result.err === undefined ? left : `${result.err}\n${left}` });

/** Observes the restart over the started herdr of `scratch` and writes what it saw into `directory`, with the serves reported as `expected` says. */
async function checkStarted(directory: string, scratch: Scratch, expected: Expected): Promise<ScratchResult> {
  const serve = await serveStatusInto(directory, scratch, expected);
  try {
    return report(directory, await observe(scratch), serve);
  } catch (error) {
    return failedCheck(directory, error);
  }
}

/** Prints the command's `result` and sets its exit code. */
export function print(result: ScratchResult): void {
  if (result.out !== "") process.stdout.write(`${result.out}\n`);
  if (result.err !== undefined) process.stderr.write(`${result.err}\n`);
  process.exitCode = result.code;
}

/** Aborted when this process is asked to end. Each signal stays listened for, since `bin.ts` passes on one the terminal has already sent. */
export function signalled(): AbortSignal {
  const controller = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => controller.abort());
  return controller.signal;
}
