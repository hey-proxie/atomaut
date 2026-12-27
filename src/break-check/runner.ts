/** One run of the tests in a job's copy, with a fault written into it or without one, inside its limits. */
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { attemptAsync } from "../lib/attempt.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { noteScope } from "./copies.ts";
import { withFault } from "./faults.ts";
import type { LimitedEnd, LimitedRun, Ran, Made, Rewritten, RunInCopy, Run, RunEnd, RunnerSetup, RunRequest, Seeing, TestReport } from "./index.types.ts";
import { limitedRun } from "./limited-run.ts";
import { hasRanLine, reportOfExit } from "./output-verdict.ts";
import { PauseWatch, unfrozen } from "./pause.ts";
import { sourceHashOf } from "./source-hash.ts";

/** What a run is not given of this process's environment: a test runner inside a test runner would take itself for a worker. */
const NOT_PASSED = new Set(["RSTEST_WORKER_ID"]);
const TAIL_LINES = 20;

/** What runs a request: each in a scope of its own, named and noted, where `setup` gives their names. */
export function runnerOf(setup: RunnerSetup): Run {
  let count = 0;
  const seen = new Set<"unittest">();
  return async (request) => {
    count += 1;
    const scope = setup.scopeName?.(count) ?? null;
    if (scope !== null) await noteScope(setup.directory, scope);
    return runIn({ ...setup, seen }, request, scope);
  };
}

/** Run `request` in its copy, set up by `setup`, in `scope` if there is one; the copy holds the fault only while this runs. */
async function runIn(setup: Seeing, request: RunRequest, scope: string | null): Promise<RunEnd> {
  const report = join(setup.directory, `job-${request.job}`, "report.json");
  await rm(report, { force: true });
  return withFaultIn(setup.copies[request.job]!, request.fault, () => timedRun(setup, request, { scope, report }));
}

/** What `run` answers while `fault` is written into the copy at `copy`, which is as it was afterwards. A file that is not the one the fault was placed in is not broken. */
async function withFaultIn(copy: string, fault: RunRequest["fault"], run: RunInCopy): Promise<RunEnd> {
  if (fault === null) return run();
  const path = join(copy, fault.file);
  const original = await readFile(path, "utf8");
  if (fault.sourceHash !== undefined && fault.sourceHash !== sourceHashOf(original)) return { stopped: "changed", report: null, wallMs: 0 };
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
async function timedRun(setup: Seeing, request: RunRequest, made: Made): Promise<RunEnd> {
  const pause = new PauseWatch();
  const since = Date.now();
  const end = await limitedRun(limitedOf(setup, request, made));
  const stopped = unfrozen(end.stopped, pause);
  pause.end();
  return { stopped, wallMs: Date.now() - since, ...(await saidBy(setup, request, { end, made })) };
}

/** What `limitedRun` is given for `request` by `setup`, in `scope` and with the report at `report`: a command given whole has no test file after it, and what it prints is kept. */
function limitedOf(setup: Seeing, request: RunRequest, { scope, report }: Made): LimitedRun {
  const { command, bailArguments, isWholeCommand } = setup.selection;
  const tests = isWholeCommand ? [] : request.files;
  return {
    command: [...setup.isolations[request.job]!, ...command, ...(request.bail ? bailArguments : []), ...tests], cwd: join(setup.copies[request.job]!, setup.folder), environment: environmentOf(setup, report), isCaptured: isWholeCommand,
    memoryBytes: setup.memoryBytes, timeLimitMs: request.timeLimitMs, ...(setup.quotaPercent === undefined ? {} : { quotaPercent: setup.quotaPercent }), scope, ...(setup.scopeOptions === undefined ? {} : { scopeOptions: setup.scopeOptions }), control: setup.control, signal: setup.signal,
  };
}

/** What the run of `request` that came to `end` says of its tests, by `setup`: by its exit code and output, or by the report `made` names. */
async function saidBy(setup: Seeing, request: RunRequest, { end, made }: Ran): Promise<Omit<RunEnd, "stopped" | "wallMs">> {
  const printed = setup.selection.isWholeCommand ? { tail: tailOf(end.output) } : {};
  if (setup.selection.isByExitCode) return { ...printed, ...judgedByExit(setup.seen, request, end) };
  return { ...printed, report: await reportAt(made.report, setup.copies[request.job]!) };
}

/** What the exit `code` and `output` of a run say; the run without a `fault` tells `seen` which runner it is. */
function judgedByExit(seen: Seeing["seen"], { fault }: RunRequest, { code, output }: LimitedEnd): Pick<RunEnd, "report" | "exit" | "isUnknownRunner"> {
  if (fault === null && hasRanLine(output)) seen.add("unittest");
  const isUnittest = seen.has("unittest");
  return { report: reportOfExit({ code, output, hasRanLine: isUnittest }), ...(code === null ? {} : { exit: code }), isUnknownRunner: !isUnittest };
}

const tailOf = (output: string): string => output.trimEnd().split("\n").slice(-TAIL_LINES).join("\n");

/** The environment of a run that writes its report to `report`, as `selection` names it. Python trusts a `.pyc` whose source has its size and second, so two faults of one length would run each other's bytecode: none is written. `extra` tells a command that sizes itself by the share the share of its copy. */
function environmentOf({ selection, extra }: RunnerSetup, report: string): NodeJS.ProcessEnv {
  const inherited = Object.entries(sandboxGitEnvironment()).filter(([key]) => !NOT_PASSED.has(key));
  return { ...Object.fromEntries(inherited), PYTHONDONTWRITEBYTECODE: "1", ...extra, ...(selection.reportName === "" ? {} : { [selection.reportName]: report }) };
}

/** The report at `path`, or null when the run wrote none that can be read. A test's path loses the `copy` it ran in, so that the runs of two copies name it alike. */
async function reportAt(path: string, copy: string): Promise<TestReport | null> {
  const read = await attemptAsync(async () => namedWithin(JSON.parse(await readFile(path, "utf8")) as TestReport, copy));
  return read.ok ? read.value : null;
}

/** A report of these `tests`, with each path named from `copy`. It throws for a report of another shape, which counts as none. */
const namedWithin = ({ tests }: TestReport, copy: string): TestReport => ({ tests: tests?.map((test) => ({ ...test, testPath: test.testPath.replace(`${copy}/`, "") })) });
