/** `node scripts/journeys/run.ts`: runs the journeys' tests, decides each journey's state, and writes `report.md` and `results.json`. */
import { join } from "node:path";

import type { Journey, JourneyCommandResult, JourneyHost, JourneyOptions, JourneyResult, Results, TestRun } from "./journeys.types.ts";
import { repeatCommand, reportOf } from "./report.ts";
import { resultOf } from "./states.ts";

const refusal = (why: string): JourneyCommandResult => ({ stdout: "", stderr: `journeys: ${why}\n`, code: 2 });

/** Why the options cannot be run against `journeys`; null when they can. */
function refusalOf(journeys: readonly Journey[], { only, fault }: JourneyOptions): string | null {
  const ids = journeys.map(({ id }) => id);
  const unknown = [...only, ...(fault === null ? [] : [fault])].filter((id) => !ids.includes(id));
  if (unknown.length > 0) return `no journey ${unknown.join(", ")}; the journeys are ${ids.join(", ")}`;
  if (fault === null) return null;
  const breakable = journeys.filter((journey) => journey.fault !== undefined).map(({ id }) => id);
  if (!breakable.includes(fault)) return `${fault} has no fault to inject; --fault takes ${breakable.join(", ")}`;
  return only.length > 0 && !only.includes(fault) ? `--fault ${fault} breaks a journey that --only leaves out` : null;
}

/** The earlier results in `text` by journey, and why they were not read. */
function earlierOf(text: string | null): Readonly<{ byId: ReadonlyMap<string, JourneyResult>; problem: string }> {
  if (text === null) return { byId: new Map(), problem: "" };
  try {
    const { journeys } = JSON.parse(text) as Results;
    return { byId: new Map(journeys.map((result) => [result.id, result])), problem: "" };
  } catch (error) {
    return { byId: new Map(), problem: `journeys: the earlier results could not be read, so none is carried over: ${String(error)}\n` };
  }
}

function runOf(chosen: readonly Journey[], host: JourneyHost, fault: string | null): TestRun {
  const files = [...new Set(chosen.flatMap(({ tests }) => tests.map(({ file }) => file)))].sort((left, right) => left.localeCompare(right));
  return files.length === 0 ? { tests: [], output: "" } : host.runTests(files, fault);
}

/** The lines printed after a run: the counts, each failure with the command that repeats it, and where the report is. */
function summaryOf(results: Results, reportPath: string): string {
  const states = results.journeys.map(({ state }) => state);
  const counts = ["passed", "failed", "skipped", "stale", "unverified"].map((state) => `${states.filter((found) => found === state).length} ${state}`);
  const failures = results.journeys.filter(({ state }) => state === "failed").map((result) => `FAILED ${result.id}: ${result.reason}\n  repeat: ${repeatCommand(result)}`);
  return [...failures, `journeys: ${counts.join(", ")}`, `report: ${reportPath}`, ""].join("\n");
}

/**
 * Runs the command. The exit code is 1 when a journey run this time failed, 2 for options it refuses, and 0 otherwise.
 * @param journeys the catalogue's journeys
 * @param options the journeys to run, the one to break and the folder to write to
 * @param host what the command takes from the machine
 */
export function journeysCommand(journeys: readonly Journey[], options: JourneyOptions, host: JourneyHost): JourneyCommandResult {
  const why = refusalOf(journeys, options);
  if (why !== null) return refusal(why);
  const { only, fault, out } = options;
  const chosen = journeys.filter(({ id }) => only.length === 0 || only.includes(id));
  const earlier = earlierOf(host.read(join(out, "results.json")));
  const now = { ...host.head(), at: host.now().toISOString() };
  const run = runOf(chosen, host, fault);
  const results: Results = {
    ...now,
    journeys: journeys.map((journey) => resultOf(journey, { run: chosen.includes(journey) ? run : null, previous: earlier.byId.get(journey.id), now, changedSince: host.changedSince, isFaulted: journey.id === fault })),
  };
  host.write(join(out, "results.json"), `${JSON.stringify(results, null, 2)}\n`);
  host.write(join(out, "report.md"), reportOf(journeys, results));
  const hasFailed = results.journeys.some(({ state, isRunNow }) => isRunNow && state === "failed");
  return { stdout: summaryOf(results, join(out, "report.md")), stderr: earlier.problem, code: hasFailed ? 1 : 0 };
}
