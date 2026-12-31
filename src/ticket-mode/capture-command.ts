// @ts-check
/**
 * Nothing here touches a real instance: the key, state, ports and config directory it uses are all throwaway ones.
 */
import { constants } from "node:os";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { CommandStopError } from "../lib/processes/command-end.ts";
import type { CaptureArguments, CaptureDependencies, CaptureRequest, Running, Throwaway } from "./capture-command.types.ts";
import { defaultCaptureDependencies } from "./capture-command/real-dependencies.ts";
import { refuseBeforeStart } from "./capture-command/refusals.ts";
import { pairAndShoot } from "./capture-command/shot.ts";
import { cleanUpOnExit, endThrowaway, startThrowaway } from "./capture-command/throwaway.ts";
import { DEFAULT_SIZE, parseRoute, parseSize } from "./ui-server/capture.ts";

export function runFromCommandLine(): Promise<void> {
  refuseUnknownFlags(["--size", "--out", "--queue"], { entry: new URL("../commands/ticket-mode/capture-cli.ts", import.meta.url).href, command: "atomaut ticket:capture" });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => process.exit(128 + constants.signals[signal]));
  const { values, positionals } = parseArgs({ options: { size: { type: "string" }, out: { type: "string" }, queue: { type: "string" } }, allowPositionals: true });
  if (positionals.length !== 1) failCapture("name one route, such as /settings: atomaut ticket:capture /settings --size 1280x800 --out <file-or-dir>");
  return captureFromArguments({ route: positionals[0], size: values.size, out: values.out, queue: values.queue });
}

function captureFromArguments(commandArguments: CaptureArguments): Promise<void> {
  return writeCapture(requestOrStop(commandArguments));
}

function requestOrStop(commandArguments: CaptureArguments): CaptureRequest {
  try {
    return requestFrom(commandArguments);
  } catch (error) {
    return failCapture(String((error as Error)?.message ?? error));
  }
}

async function writeCapture(request: CaptureRequest): Promise<void> {
  try {
    const path = await captureRoute(request, defaultCaptureDependencies());
    process.stdout.write(`${path}\n`);
  } catch (error) {
    failCapture(String((error as Error)?.message ?? error));
  }
}

function requestFrom(commandArguments: CaptureArguments): CaptureRequest {
  return {
    route: parseRoute(commandArguments.route),
    size: parseSize(commandArguments.size ?? DEFAULT_SIZE),
    out: commandArguments.out ?? ".",
    queue: commandArguments.queue === undefined ? null : resolve(commandArguments.queue),
  };
}

function failCapture(message: string): never {
  throw new CommandStopError(`ticket:capture: ${message}`, 1);
}

/**
 * Captures `request`'s route, and returns the file written. Starts the throwaway instance and board, pairs, shoots, and stops both and removes the
 * throwaway directory whether it worked or not. REFUSES, before anything starts, when the working directory is in another checkout or a Chromium build is missing.
 * A capture that wrote a file notes which checkout's board it shows.
 * Both Chromium builds must start, and a refusal names the command that installs what is missing. A capture never installs anything or asks for root. A process that exits without running
 * this `finally` (a signal's exit) still ends the children and removes the directory, because `exit` runs synchronously and a signal ends through it.
 * @param request the route, the size, where the PNG goes and the queue, if any
 * @param dependencies the checkout, the requirements, and the things the capture starts, asks and writes
 */
export async function captureRoute(request: CaptureRequest, dependencies: CaptureDependencies): Promise<string> {
  refuseBeforeStart(request.route, dependencies);
  return captureInThrowaway(request, dependencies);
}

async function captureInThrowaway(request: CaptureRequest, dependencies: CaptureDependencies): Promise<string> {
  const directory = dependencies.tmp();
  const children: Running[] = [];
  const stopExitCleanup = cleanUpOnExit(directory, children, dependencies);
  try {
    return await captureFromThrowaway({ directory, children }, request, dependencies);
  } finally {
    stopExitCleanup();
    await endThrowaway(directory, children, dependencies);
  }
}

/**
 * Starts the throwaway board, captures the route from it, and notes whose board it was. @returns the file written.
 * @param throwaway the throwaway directory, and the children started so far, which the caller stops
 * @param request the route and size of the capture, and where the PNG goes
 * @param dependencies the things the capture starts, asks and writes
 */
async function captureFromThrowaway(throwaway: Pick<Throwaway, "directory" | "children">, request: CaptureRequest, dependencies: CaptureDependencies): Promise<string> {
  const written = await pairAndShoot(await startThrowaway({ ...throwaway, request, dependencies }), request, dependencies);
  dependencies.note(`captured the board of ${dependencies.checkout}`);
  return written;
}
