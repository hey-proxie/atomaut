/**
 * THE UPDATE'S HALF OF THE RESTART WATCH (HEY-374): it takes a sample of every service that runs all the time, and says each that restarted too often. It never fails the update.
 * @module
 */
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { attempt, messageOf } from "../../lib/attempt.ts";
import type { ConventionsUpdate } from "../programs/plugin-install.types.ts";
import type { ServiceDeps as ServiceDependencies } from "../service.ts";
import { writeAtomic } from "../write-atomic.ts";
import { restartingServices, samplesRead, sayRestarting } from "./finding.ts";
import type { RestartSeams } from "./finding.types.ts";
import { readServices } from "./reading.ts";
import { samplesPath, withReadings } from "./samples.ts";

const TAIL_BYTES = 64 * 1024;

export const liveRestartSeams = (services: ServiceDependencies): RestartSeams => ({ services, now: Date.now, readTail, writeAtomic: (path, text) => writeAtomic(path, text, 0o600) });

/** The last {@link TAIL_BYTES} of the file at `path`, or null when it cannot be read: a log of thousands of crashes is not read whole. */
export function readTail(path: string): string | null {
  const read = attempt(() => tailOf(path));
  return read.ok ? read.value : null;
}

function tailOf(path: string): string {
  const file = openSync(path, "r");
  try {
    return lastBytes(file);
  } finally {
    closeSync(file);
  }
}

function lastBytes(file: number): string {
  const { size } = fstatSync(file);
  const buffer = Buffer.alloc(Math.min(size, TAIL_BYTES));
  readSync(file, buffer, 0, buffer.length, size - buffer.length);
  return buffer.toString("utf8");
}

/**
 * Says each finding as a failure line and keeps this update's sample. Never throws.
 * @param seams the machine, the clock, the log reader and the writer
 */
export function reportRestarts(seams: RestartSeams): ConventionsUpdate {
  const done = attempt(() => sampleAndSay(seams));
  return done.ok ? done.value : { said: [], failed: [`the services' restarts could not be read: ${messageOf(done.error).split("\n", 1)[0]}`] };
}

function sampleAndSay(seams: RestartSeams): ConventionsUpdate {
  const samples = samplesRead(seams);
  const readings = readServices(seams.services);
  const findings = restartingServices(seams, { samples, readings });
  const { env, home } = seams.services;
  const kept = JSON.stringify(withReadings(samples, readings, seams.now()));
  seams.writeAtomic(samplesPath(env, home), `${kept}\n`);
  return { said: [], failed: findings.map(sayRestarting) };
}
