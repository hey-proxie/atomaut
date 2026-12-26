// @ts-check
/**
 * The read of the fleet's box record (HEY-209): `tickets.fleetCommand` followed by `status --json`, the same client and the same access the board reads a fleet job through (`job status <id> --json`, HEY-187).
 */
import { execFile } from "node:child_process";
import { DEFAULT_FLEET_COMMAND, READ_TIMEOUT_MS } from "../wait-on/wait-read.ts";
import type { FleetStatusRead, KilledFailure } from "./read.types.ts";
import type { FleetRun } from "../wait-on/wait-read.types.ts";

const MS_PER_SECOND = 1000;

/** The fleet client could not be started at all: this host has none (`ENOENT`), which is a host with no fleet and not a failed read. */
export class FleetClientAbsent extends Error {}

// eslint-disable-next-line unicorn/prefer-default-parameters -- a null text reads as empty too, which a default parameter (for undefined only) would not give
const firstLine = (text: unknown): string => String(text ?? "").split("\n").map((line) => line.trim()).find((line) => line !== "") ?? "";

/** Runs `command` (`fleet` unless the host sets `tickets.fleetCommand`) with `status --json` (no shell) and answers what it printed, in `environment`. Rejects, saying so, when it exits non-zero or outlives `timeoutMs`, and with {@link FleetClientAbsent} when it cannot start. */
export function fleetStatusVia({ command = DEFAULT_FLEET_COMMAND, timeoutMs = READ_TIMEOUT_MS, env: environment = process.env }: FleetRun = {}): FleetStatusRead {
  const [program = "fleet", ...prefix] = command;
  return () => new Promise((resolve, reject) => {
    execFile(program, [...prefix, "status", "--json"], { encoding: "utf8", timeout: timeoutMs, killSignal: "SIGKILL", env: environment }, (error, stdout, stderr) => {
      if (error === null) return resolve(stdout);
      const failure = error as KilledFailure;
      if (failure.code === "ENOENT") return reject(new FleetClientAbsent(`${program} is not on this host`));
      reject(new Error(failure.killed === true ? `fleet status did not answer in ${timeoutMs / MS_PER_SECOND} s` : `fleet status failed: ${firstLine(stderr) || firstLine(error.message)}`));
    });
  });
}
