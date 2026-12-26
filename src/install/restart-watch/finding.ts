/**
 * THE SERVICES THAT KEEP RESTARTING (HEY-374): more than 10 starts in the last hour. Read by the update, which says each, and by `doctor`, which has a row for each. Nothing here writes.
 * @module
 */
import { errorLineOf } from "./error-line.ts";
import { readServices } from "./reading.ts";
import type { Reading } from "./reading.types.ts";
import { countingSamples, samplesOf, samplesPath } from "./samples.ts";
import type { Sample } from "./samples.types.ts";
import type { ReadSoFar, RestartSeams, Restarting } from "./finding.types.ts";

export const RESTART_LIMIT = 10;

/**
 * The samples the file holds, read through `services`: none when there is no file, as before.
 * @param seams the machine whose service file is read
 * @param seams.services the machine's service reads, and where its files are
 */
export const samplesRead = ({ services }: Pick<RestartSeams, "services">): Sample[] => {
  const text = services.read(samplesPath(services.env, services.home));
  return text === null ? [] : samplesOf(text);
};

/**
 * @param seams the machine, the clock and the log reader
 * @param read what was read already; the sample file and the services are read for what is left out
 */
export function restartingServices(seams: Pick<RestartSeams, "services" | "now" | "readTail">, read: ReadSoFar = {}): Restarting[] {
  const { samples = samplesRead(seams), readings = readServices(seams.services) } = read;
  return readings.flatMap((reading) => findingOf(reading, samples, seams));
}

function findingOf(reading: Reading, samples: readonly Sample[], seams: Pick<RestartSeams, "services" | "now" | "readTail">): Restarting[] {
  const oldest = countingSamples(samples, reading, seams.now()).at(0);
  const count = oldest === undefined ? reading.runs : reading.runs - oldest.runs;
  const isFailing = oldest !== undefined || (reading.lastExit !== 0 && !reading.running);
  if (!isFailing || count <= RESTART_LIMIT) return [];
  return [{ service: reading.service, count, over: oldest === undefined ? "loaded" : "hour", lastExit: reading.lastExit, line: errorLineOf(logOf(reading, seams) ?? ""), readLog: readLogOf(reading) }];
}

const journalArguments = (id: string) => ["--user", "-u", id, "-n", "200", "-o", "cat"];

function logOf({ unit }: Reading, { services, readTail }: Pick<RestartSeams, "services" | "readTail">): string | null {
  return unit.manager === "launchd" ? readTail(String(unit.log)) : services.run("journalctl", journalArguments(unit.id)).stdout;
}

const readLogOf = ({ unit }: Reading): string => (unit.manager === "launchd" ? `read ${unit.log}` : `run \`journalctl --user -u ${unit.id}\``);

/** The one wording of a finding, which the update and `doctor` both say: the `service`, its `count` of starts `over` the hour or since loaded, the `lastExit` and the error `line`. */
export function sayRestarting({ service, count, over, lastExit, line }: Restarting): string {
  const counted = over === "hour" ? `restarted ${count} times in the last hour` : `has run ${count} times since it was loaded and last exited ${lastExit}`;
  return `the ${service} service ${counted}${line === null ? "" : `: ${line}`}`;
}
