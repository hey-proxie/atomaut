/** One run of the tests in a job's copy, with a fault written into it or without one, inside its limits. */
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { attemptAsync } from "../lib/attempt.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { noteScope } from "./copies.ts";
import { withFault } from "./faults.ts";
import type { Made, Rewritten, RunInCopy, Run, RunEnd, RunnerSetup, RunRequest, TestReport } from "./index.types.ts";
import { limitedRun } from "./limited-run.ts";
import { PauseWatch, unfrozen } from "./pause.ts";

/** What a run is not given of this process's environment: a test runner inside a test runner would take itself for a worker. */
const NOT_PASSED = new Set(["RSTEST_WORKER_ID"]);

/** What runs a request: each in a scope of its own, named and noted, where `setup` gives their names. */
export function runnerOf(setup: RunnerSetup): Run {
  let count = 0;
  return async (request) => {
    count += 1;
    const scope = setup.scopeName?.(count) ?? null;
    if (scope !== null) await noteScope(setup.directory, scope);
    return runIn(setup, request, scope);
  };
}

/** Run `request` in its copy, set up by `setup`, in `scope` if there is one; the copy holds the fault only while this runs. */
async function runIn(setup: RunnerSetup, request: RunRequest, scope: string | null): Promise<RunEnd> {
  const report = join(setup.directory, `job-${request.job}`, "report.json");
  await rm(report, { force: true });
  return withFaultIn(setup.copies[request.job]!, request.fault, () => timedRun(setup, request, { scope, report }));
}

/** What `run` answers while `fault` is written into the copy at `copy`, which is as it was afterwards. */
async function withFaultIn(copy: string, fault: RunRequest["fault"], run: RunInCopy): Promise<RunEnd> {
  if (fault === null) return run();
  const path = join(copy, fault.file);
  const original = await readFile(path, "utf8");
  return whileRewritten({ path, original, text: withFault(original, fault) }, run);
}

async function whileRewritten({ path, text, original }: Rewritten, run: RunInCopy): Promise<RunEnd> {
  try {
    await writeFile(path, text);
    return await run();
  } finally {
    await writeFile(path, original);
  }
}

/** The command of `request`, run and timed as `setup` says, in the scope and with the report of `made`. */
async function timedRun(setup: RunnerSetup, request: RunRequest, made: Made): Promise<RunEnd> {
  const { command, bailArguments } = setup.selection;
  const pause = new PauseWatch();
  const since = Date.now();
  const stopped = await limitedRun({
    command: [...setup.isolations[request.job]!, ...command, ...(request.bail ? bailArguments : []), ...request.files], cwd: setup.copies[request.job]!, environment: environmentOf(setup, made.report),
    memoryBytes: setup.memoryBytes, timeLimitMs: request.timeLimitMs, scope: made.scope, control: setup.control, signal: setup.signal,
  });
  const judged = unfrozen(stopped, pause);
  pause.end();
  return { stopped: judged, report: await reportAt(made.report), wallMs: Date.now() - since };
}

function environmentOf({ selection }: RunnerSetup, report: string): NodeJS.ProcessEnv {
  const inherited = Object.entries(sandboxGitEnvironment()).filter(([key]) => !NOT_PASSED.has(key));
  return { ...Object.fromEntries(inherited), [selection.reportName]: report };
}

/** The report at `path`, or null when the run wrote none that can be read. */
async function reportAt(path: string): Promise<TestReport | null> {
  const read = await attemptAsync(async () => JSON.parse(await readFile(path, "utf8")) as TestReport);
  return read.ok ? read.value : null;
}
