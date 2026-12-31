/** `node scripts/journeys/run.ts`: runs the journeys' tests, decides each journey's state, and writes `report.md` and `results.json`. */
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { journeyResultOf } from "./journey-result.ts";
import type { Earlier, Journey, JourneyCommandResult, JourneyHost, JourneyOptions, Results, ResultSources, TestRun } from "./journeys.types.ts";
import { repeatCommand, reportOf, stateCounts } from "./report.ts";

/**
 * Runs the command from its words. The exit code is 1 when a journey run this time failed, 2 for words or options it refuses, and 0 otherwise.
 * @param journeys the catalogue's journeys
 * @param words the command line after the script's name
 * @param host what the command takes from the machine
 */
export function journeysCommand(journeys: readonly Journey[], words: readonly string[], host: JourneyHost): JourneyCommandResult {
  const options = optionsOf(words, host.defaultOut);
  if (typeof options === "string") return refusal(options);
  const why = refusalOf(journeys, options);
  return why === null ? runJourneys(journeys, options, host) : refusal(why);
}

/** The options `words` name, with `defaultOut` when they name no folder, or why they cannot be read. */
function optionsOf(words: readonly string[], defaultOut: string): JourneyOptions | string {
  try {
    return parsedOptions(words, defaultOut);
  } catch (error) {
    return (error as Error).message;
  }
}

function parsedOptions(words: readonly string[], defaultOut: string): JourneyOptions {
  const { values } = parseArgs({ args: [...words], options: { only: { type: "string", multiple: true }, fault: { type: "string" }, out: { type: "string" } } });
  return { only: values.only ?? [], fault: values.fault ?? null, out: values.out === undefined ? defaultOut : resolve(values.out) };
}

const refusal = (why: string): JourneyCommandResult => ({ stdout: "", stderr: `journeys: ${why}\n`, code: 2 });

/** Why the journeys that `only` and `fault` name cannot be run against `journeys`; null when they can. */
function refusalOf(journeys: readonly Journey[], { only, fault }: JourneyOptions): string | null {
  const ids = journeys.map(({ id }) => id);
  const unknown = [...only, ...(fault === null ? [] : [fault])].filter((id) => !ids.includes(id));
  if (unknown.length > 0) return `no journey ${unknown.join(", ")}; the journeys are ${ids.join(", ")}`;
  return fault === null ? null : faultRefusal(journeys, fault, only);
}

function faultRefusal(journeys: readonly Journey[], fault: string, only: readonly string[]): string | null {
  const breakable = journeys.filter((journey) => journey.fault !== undefined).map(({ id }) => id);
  if (!breakable.includes(fault)) return `${fault} has no fault to inject; --fault takes ${breakable.join(", ")}`;
  return only.length > 0 && !only.includes(fault) ? `--fault ${fault} breaks a journey that --only leaves out` : null;
}

function runJourneys(journeys: readonly Journey[], options: JourneyOptions, host: JourneyHost): JourneyCommandResult {
  const earlier = earlierOf(host.read(join(options.out, "results.json")));
  const results = resultsOf(journeys, options, { host, earlier });
  const reportPath = join(options.out, "report.md");
  host.write(join(options.out, "results.json"), `${JSON.stringify(results, null, 2)}\n`);
  host.write(reportPath, reportOf(journeys, results));
  const hasFailed = results.journeys.some(({ state, isRunNow }) => isRunNow && state === "failed");
  return { stdout: summaryOf(results, reportPath), stderr: earlier.problem, code: hasFailed ? 1 : 0 };
}

/** The earlier results in `text`, none when there is no file or it cannot be read. */
function earlierOf(text: string | null): Earlier {
  return text === null ? { byId: new Map(), problem: "" } : parsedEarlier(text);
}

function parsedEarlier(text: string): Earlier {
  try {
    return byIdOf(JSON.parse(text) as Results);
  } catch (error) {
    return { byId: new Map(), problem: `journeys: the earlier results could not be read, so none is carried over: ${String(error)}\n` };
  }
}

const byIdOf = ({ journeys }: Results): Earlier => ({ byId: new Map(journeys.map((result) => [result.id, result])), problem: "" });

function resultsOf(journeys: readonly Journey[], { only, fault }: JourneyOptions, { host, earlier }: ResultSources): Results {
  const chosen = journeys.filter(({ id }) => only.length === 0 || only.includes(id));
  const now = { ...host.head(), at: host.now().toISOString() };
  const run = runOf(chosen, host, fault);
  const evidenceOf = (journey: Journey) => ({ run: chosen.includes(journey) ? run : null, previous: earlier.byId.get(journey.id), now, changedSince: host.changedSince, isFaulted: journey.id === fault });
  return { ...now, journeys: journeys.map((journey) => journeyResultOf(journey, evidenceOf(journey))) };
}

function runOf(chosen: readonly Journey[], host: JourneyHost, fault: string | null): TestRun {
  const files = [...new Set(chosen.flatMap(({ tests }) => tests.map(({ file }) => file)))].toSorted((left, right) => left.localeCompare(right));
  return files.length === 0 ? { report: { tests: [], files: [], unhandledErrors: [] }, output: "" } : host.runTests(files, fault);
}

/**
 * The lines printed after a run: each failure with the command that repeats it, the counts, and where the report is.
 * @param results what the run found
 * @param reportPath where the report was written
 */
function summaryOf(results: Results, reportPath: string): string {
  const failures = results.journeys.filter(({ state }) => state === "failed").map((result) => `FAILED ${result.id}: ${result.reason}\n  repeat: ${repeatCommand(result)}`);
  return [...failures, `journeys: ${stateCounts(results.journeys)}`, `report: ${reportPath}`, ""].join("\n");
}
