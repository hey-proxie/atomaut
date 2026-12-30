// @ts-check
/** The job service's client, run with no shell: one job's status, and the lease list. */
import { execFile } from "node:child_process";

import { isFleetJobId } from "../wait-parse.ts";
import type { FleetRun, ListingRead } from "../wait-read.types.ts";
import type { FleetJobStatusRead, KilledError } from "./fleet-client.types.ts";
import { firstLine } from "./read-values.ts";

export const MS_PER_SECOND = 1000;

/** How long one `fleet job status`, or one ask of the tracker, may run before it is cut. */
export const READ_TIMEOUT_MS = 30 * MS_PER_SECOND;

/** The program that is the job service's client, as an argv prefix: `tickets.fleetCommand`. A bare `fleet` unless a host says otherwise. */
export const DEFAULT_FLEET_COMMAND: readonly string[] = Object.freeze(["fleet"]);

/**
 * Runs `command` (`fleet` unless the host sets `tickets.fleetCommand`) with `job status <id> --json` (no shell) and answers what it printed, in `env`. Rejects, saying so, when it exits non-zero, cannot start or outlives `timeoutMs`. The ID is checked again here: it is handed to a program, and a `Wait` that was built or restored without the shape check must not be read as an option.
 * @param run what the program is run with
 * @param run.command the client's argv prefix, `fleet` by default
 * @param run.timeoutMs how long the program may run
 * @param run.env the environment it runs in
 */
export function fleetJobStatusVia({ command = DEFAULT_FLEET_COMMAND, timeoutMs = READ_TIMEOUT_MS, env: environment = process.env }: FleetRun = {}): FleetJobStatusRead {
  const [program = "fleet", ...prefix] = command;
  return (id) => new Promise((resolve, reject) => {
    if (!isFleetJobId(id)) return reject(new Error(`${JSON.stringify(id)} is not a fleet job ID`));
    execFile(program, [...prefix, "job", "status", id, "--json"], { encoding: "utf8", timeout: timeoutMs, killSignal: "SIGKILL", env: environment }, (error, stdout, stderr) => {
      if (error === null) return resolve(stdout);
      const isCut = (error as NodeJS.ErrnoException & KilledError).killed === true;
      reject(new Error(isCut ? `fleet job status ${id} did not answer in ${timeoutMs / MS_PER_SECOND} s` : `fleet job status ${id} failed: ${firstLine(stderr) || firstLine(error.message)}`));
    });
  });
}

/**
 * Runs `command` with `lease list --json` (no shell) and answers what it printed, in `env`. Rejects, saying so, when it exits non-zero, cannot start or outlives `timeoutMs`.
 * @param run what the program is run with
 * @param run.command the client's argv prefix, `fleet` by default
 * @param run.timeoutMs how long the program may run
 * @param run.env the environment it runs in
 */
export function fleetLeasesVia({ command = DEFAULT_FLEET_COMMAND, timeoutMs = READ_TIMEOUT_MS, env: environment = process.env }: FleetRun = {}): ListingRead {
  const [program = "fleet", ...prefix] = command;
  return () => new Promise((resolve, reject) => {
    execFile(program, [...prefix, "lease", "list", "--json"], { encoding: "utf8", timeout: timeoutMs, killSignal: "SIGKILL", env: environment }, (error, stdout, stderr) => {
      if (error === null) return resolve(stdout);
      const isCut = (error as NodeJS.ErrnoException & KilledError).killed === true;
      reject(new Error(isCut ? `fleet lease list did not answer in ${timeoutMs / MS_PER_SECOND} s` : `fleet lease list failed: ${firstLine(stderr) || firstLine(error.message)}`, { cause: error }));
    });
  });
}
