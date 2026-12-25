/**
 * THE SAMPLES THE UPDATE TAKES OF EACH SERVICE'S STARTS (HEY-374), `service-restarts.json` in the atomaut home: the count over the last hour is the reading now less the oldest sample in it.
 * The update takes them, not the watchdog, which is registered only beside a board and reads its settings.
 * @module
 */
import { join } from "node:path";
import { attempt } from "../../lib/attempt.ts";
import { agentOrgHome } from "../paths.ts";
import type { Env as Environment } from "../paths.types.ts";
import type { Reading } from "./reading.types.ts";
import type { Sample } from "./samples.types.ts";

export const WINDOW_MS = 60 * 60_000;

export const samplesPath = (environment: Environment, home: string): string => join(agentOrgHome(environment, home), "service-restarts.json");

const isSample = (value: unknown): value is Sample => {
  const sample = value as Partial<Sample> | null;
  return typeof sample?.service === "string" && Number.isFinite(sample.at) && Number.isFinite(sample.runs);
};

/** The samples in `text`, or none when there is no file or it does not parse: a damaged file starts again. */
// eslint-disable-next-line unicorn/prefer-default-parameters -- a default covers only undefined, and a null text (no file) must read as empty too
export function samplesOf(text: string | null): Sample[] {
  const parsed = attempt((): unknown => JSON.parse(text ?? "[]"));
  return parsed.ok && Array.isArray(parsed.value) ? parsed.value.filter(isSample) : [];
}

/** The `samples` to keep once `readings` are taken at `now`. */
export function withReadings(samples: readonly Sample[], readings: readonly Pick<Reading, "service" | "runs">[], now: number): Sample[] {
  return readings.flatMap((reading) => [...countingSamples(samples, reading, now), { service: reading.service, at: now, runs: reading.runs }]);
}

/**
 * The `samples` of the service of `reading` that still count at `now`: those of the last hour, and none from before the count went back (the job was loaded again).
 */
export function countingSamples(samples: readonly Sample[], reading: Pick<Reading, "service" | "runs">, now: number): Sample[] {
  const recent = samples.filter((sample) => sample.service === reading.service && now - sample.at <= WINDOW_MS && sample.at <= now);
  const reset = recent.findLastIndex((sample, index) => sample.runs > (recent[index + 1]?.runs ?? reading.runs));
  return recent.slice(reset + 1);
}
