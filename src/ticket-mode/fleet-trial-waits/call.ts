// @ts-check
/**
 * The run of the fleet client's `trial` command (HEY-558): `tickets.fleetCommand` followed by `trial ...`, the same client and access the board reads the fleet through. Every command it runs is safe to repeat.
 */
import { execFile } from "node:child_process";

import { FleetClientAbsentError } from "../fleet-boxes/read.ts";
import type { KilledFailure } from "../fleet-boxes/read.types.ts";
import type { FleetRun } from "../wait-on/wait-read.types.ts";
import { DEFAULT_FLEET_COMMAND, READ_TIMEOUT_MS } from "../wait-on/wait-read/fleet-client.ts";
import type { FailedRun, FleetTrial } from "./index.types.ts";
import { FleetTrialSubcommandUnknownError } from "./subcommand-unknown.ts";
import { FleetTrialUnknownError } from "./unknown.ts";

const MS_PER_SECOND = 1000;

/**
 * Runs `command trial <arguments>` (no shell) and answers what it printed. Rejects, saying so, when it exits non-zero or outlives its time, with {@link FleetClientAbsentError} when it cannot start, with
 * {@link FleetTrialUnknownError} when the client is too old to know `trial` and with {@link FleetTrialSubcommandUnknownError} when `notices` is asked of a client too old for it.
 * @param run the client's argv prefix `command`, how long it may run (`timeoutMs`) and its environment (`env`)
 */
export function fleetTrialVia(run: FleetRun = {}): FleetTrial {
  const { command = DEFAULT_FLEET_COMMAND, timeoutMs = READ_TIMEOUT_MS, env: environment = process.env } = run;
  const [program = "fleet", ...prefix] = command;
  return (trialArguments) => new Promise((resolve, reject) => {
    execFile(program, [...prefix, "trial", ...trialArguments], { encoding: "utf8", timeout: timeoutMs, killSignal: "SIGKILL", env: environment }, (error, stdout, stderr) => {
      if (error === null) return resolve(stdout);
      reject(failureOf({ error, stdout, stderr, program, timeoutMs, subcommand: trialArguments[0] }));
    });
  });
}

/** The error of a `run` that did not exit 0. PURE. */
function failureOf(run: FailedRun): Error {
  const { error, stderr, program, timeoutMs, subcommand } = run;
  const failure = error as KilledFailure;
  if (failure.code === "ENOENT") return new FleetClientAbsentError(`${program} is not on this host`);
  const unknown = olderClientOf(run);
  if (unknown !== null) return unknown;
  const why = failure.killed === true ? `did not answer in ${timeoutMs / MS_PER_SECOND} s` : `failed: ${oneLine(stderr) || oneLine(error.message)}`;
  return new Error(`fleet trial ${subcommand} ${why}`);
}

/** The error of a run of `program` whose `stdout` or `stderr` holds a usage line that shows the client is too old for `subcommand`, or null. Exit code 2 alone does not say so: an unreachable control plane exits 2 too. PURE. */
function olderClientOf({ stdout, stderr, program, subcommand }: FailedRun): FleetTrialUnknownError | FleetTrialSubcommandUnknownError | null {
  const printed = `${stderr}\n${stdout}`;
  const usage = /^usage: fleet .*$/m.exec(printed)?.[0];
  if (usage === undefined) return null;
  if (!printed.includes("fleet trial")) return new FleetTrialUnknownError(`${program} does not know \`trial\``);
  return subcommand === "notices" && !/\bnotices\b/.test(usage) ? new FleetTrialSubcommandUnknownError(`${program} does not know \`trial notices\``) : null;
}

/** `text` as one line, so a failure is one line of the board's log. PURE. */
const oneLine = (text: string): string => text.split("\n").map((line) => line.trim()).filter((line) => line !== "").join(" ");
