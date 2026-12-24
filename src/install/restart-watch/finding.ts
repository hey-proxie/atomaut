/**
 * THE SERVICES THAT KEEP RESTARTING (HEY-374): more than 10 starts in the last hour. Read by the update, which says each, and by `doctor`, which has a row for each. Nothing here writes.
 * @module
 */
import type { ServiceDeps, ServiceName } from "../service.ts";
import { errorLineOf } from "./error-line.ts";
import { type Reading, readServices } from "./reading.ts";
import { countingSamples, type Sample, samplesOf, samplesPath } from "./samples.ts";

export const RESTART_LIMIT = 10;

export type RestartSeams = Readonly<{
  services: ServiceDeps;
  now: () => number;
  /** The last 64 KB of a log file, or null when it cannot be read. */
  readTail: (path: string) => string | null;
  writeAtomic: (path: string, text: string) => void;
}>;

/** A finding: `over` says whether the starts are counted over the last hour, or (with no sample) since the job was loaded. `readLog` is the command or file a person reads. */
export type Restarting = Readonly<{ service: ServiceName; count: number; over: "hour" | "loaded"; lastExit: number; line: string | null; readLog: string }>;

export const samplesRead = ({ services }: Pick<RestartSeams, "services">): Sample[] => samplesOf(services.read(samplesPath(services.env, services.home)));

/** What a caller that already read the machine hands on: the samples counted against and the readings judged. */
type Read = Readonly<{ samples?: readonly Sample[]; readings?: readonly Reading[] }>;

/**
 * @param seams the machine, the clock and the log reader
 * @param read what was read already; the sample file and the services are read for what is left out
 */
export function restartingServices(seams: Pick<RestartSeams, "services" | "now" | "readTail">, read: Read = {}): Restarting[] {
  const { samples = samplesRead(seams), readings = readServices(seams.services) } = read;
  return readings.flatMap((reading) => findingOf(reading, samples, seams));
}

function findingOf(reading: Reading, samples: readonly Sample[], seams: Pick<RestartSeams, "services" | "now" | "readTail">): Restarting[] {
  const oldest = countingSamples(samples, reading, seams.now()).at(0);
  const count = oldest === undefined ? reading.runs : reading.runs - oldest.runs;
  const failing = oldest !== undefined || (reading.lastExit !== 0 && !reading.running);
  if (count <= RESTART_LIMIT || !failing) return [];
  return [{ service: reading.service, count, over: oldest === undefined ? "loaded" : "hour", lastExit: reading.lastExit, line: errorLineOf(logOf(reading, seams) ?? ""), readLog: readLogOf(reading) }];
}

const journalArgs = (id: string) => ["--user", "-u", id, "-n", "200", "-o", "cat"];

function logOf({ unit }: Reading, { services, readTail }: Pick<RestartSeams, "services" | "readTail">): string | null {
  return unit.manager === "launchd" ? readTail(String(unit.log)) : services.run("journalctl", journalArgs(unit.id)).stdout;
}

const readLogOf = ({ unit }: Reading): string => (unit.manager === "launchd" ? `read ${unit.log}` : `run \`journalctl --user -u ${unit.id}\``);

/** The one wording of a finding, which the update and `doctor` both say: the `service`, its `count` of starts `over` the hour or since loaded, the `lastExit` and the error `line`. */
export function sayRestarting({ service, count, over, lastExit, line }: Restarting): string {
  const counted = over === "hour" ? `restarted ${count} times in the last hour` : `has run ${count} times since it was loaded and last exited ${lastExit}`;
  return `the ${service} service ${counted}${line === null ? "" : `: ${line}`}`;
}
