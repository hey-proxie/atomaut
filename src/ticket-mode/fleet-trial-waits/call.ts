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

const MS_PER_SECOND = 1000;

/** The client does not know `trial`: it answered with its general usage line, which names no `fleet trial`. */
export class FleetTrialUnknownError extends Error {
  override name = "FleetTrialUnknownError";
}

/**
 * Runs `command trial <arguments>` (no shell) and answers what it printed. Rejects, saying so, when it exits non-zero or outlives its time, with {@link FleetClientAbsentError} when it cannot start and with
 * {@link FleetTrialUnknownError} when the client is too old to know `trial`.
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
  const { error, stdout, stderr, program, timeoutMs, subcommand } = run;
  const failure = error as KilledFailure;
  if (failure.code === "ENOENT") return new FleetClientAbsentError(`${program} is not on this host`);
  if (isOlderClientsUsage(`${stderr}\n${stdout}`)) return new FleetTrialUnknownError(`${program} does not know \`trial\``);
  const why = failure.killed === true ? `did not answer in ${timeoutMs / MS_PER_SECOND} s` : `failed: ${oneLine(stderr) || oneLine(error.message)}`;
  return new Error(`fleet trial ${subcommand} ${why}`);
}

/** Whether `printed` is the usage line of a client that does not know `trial`. Exit code 2 alone does not say so: an unreachable control plane exits 2 too. PURE. */
const isOlderClientsUsage = (printed: string): boolean => /^usage: fleet /m.test(printed) && !printed.includes("fleet trial");

/** `text` as one line, so a failure is one line of the board's log. PURE. */
const oneLine = (text: string): string => text.split("\n").map((line) => line.trim()).filter((line) => line !== "").join(" ");
