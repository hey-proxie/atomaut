/** The faults tried in copies of the checkout, which are gone when the trying ends, however it ends. */
import { execFile } from "node:child_process";
import { rm } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { RUN_UNIT_ENV } from "../ticket-mode/run-scope/scope.ts";
import { makeCopy, makeRunDirectory } from "./copies.ts";
import { isolationOf } from "./isolation.ts";
import type { BreakCheckDependencies, CopyTrial, Fault, Options, Plan, ScopeName, Selection, TrialResults } from "./index.types.ts";
import { scopeProperties } from "./limited-run.ts";
import { runnerOf } from "./runner.ts";
import { scopeNameOf } from "./scope-name.ts";
import { reportOf } from "./table.ts";
import { runTrials } from "./trials.ts";

const MS_PER_MINUTE = 60_000;
const MOST_OUTPUT = 64 * 1024 * 1024;
const SIGNALLED_EXIT = 130;
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** Try the faults of `plan` over `dependencies`, and print what came of them. A signal ends the runs, and the copies go before this settles. */
export async function trialsOf(dependencies: BreakCheckDependencies, plan: Plan): Promise<number> {
  const stop = new AbortController();
  const stopping = (): void => stop.abort();
  for (const signal of SIGNALS) process.on(signal, stopping);
  const report = await tryInCopies(dependencies, plan, stop.signal);
  for (const signal of SIGNALS) process.off(signal, stopping);
  if (stop.signal.aborted) return SIGNALLED_EXIT;
  dependencies.print(report);
  return 0;
}

async function tryInCopies(dependencies: BreakCheckDependencies, plan: Plan, stop: AbortSignal): Promise<string> {
  const selection = await selectionOf(plan);
  const scopeName = await scopeNames(dependencies, plan.options);
  const jobs = scopeName === null ? 1 : plan.jobs;
  const directory = await makeRunDirectory();
  try {
    const results = await tried({ dependencies, plan: { ...plan, jobs }, selection, scopeName }, directory, stop);
    return reportOf(results, plan.options.memoryBytes, notesOf(scopeName, plan.faults, selection));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** What the checkout at `root` says, by its own `selector`, of the files of `faults`. */
async function selectionOf({ root, selector, faults }: Plan): Promise<Selection> {
  const files = [...new Set(faults.map((fault) => fault.file))];
  const { stdout } = await promisify(execFile)(process.execPath, [selector, root, ...files], { maxBuffer: MOST_OUTPUT });
  return JSON.parse(stdout) as Selection;
}

/** Where `canScope` says a scope holds both limits, `memoryBytes` among them, the name of each run's scope, in the run `environment` names; else null. */
async function scopeNames({ canScope, environment }: BreakCheckDependencies, { memoryBytes }: Options): Promise<ScopeName | null> {
  if (!(await canScope(scopeProperties({ memoryBytes, timeLimitMs: MS_PER_MINUTE })))) return null;
  const run = { unit: environment[RUN_UNIT_ENV], since: Date.now(), pid: process.pid };
  return (count) => scopeNameOf(run, count);
}

/** One copy for each job of `plan` under `directory`, and the faults tried in them by `selection` until the time ends or `stop` says so; `dependencies` and `scopeName` hold each run. */
async function tried({ dependencies, plan, selection, scopeName }: CopyTrial, directory: string, stop: AbortSignal): Promise<TrialResults> {
  const copies = Array.from({ length: plan.jobs }, (_, job) => resolve(directory, `copy-${job}`));
  for (const copy of copies) await makeCopy(plan.root, copy);
  const deadline = plan.since + plan.options.minutes * MS_PER_MINUTE;
  const left = Math.max(0, deadline - Date.now());
  const signal = AbortSignal.any([stop, AbortSignal.timeout(left)]);
  const isolation = await isolationOf(directory);
  const run = runnerOf({ directory, copies, selection, isolation, memoryBytes: plan.options.memoryBytes, scopeName, control: dependencies.control, signal });
  const now = (): number => (stop.aborted ? Infinity : Date.now());
  const faults = plan.faults.filter((fault) => selection.files[fault.file] !== undefined);
  return runTrials({ faults, tests: selection.files, jobs: plan.jobs, deadline, now, run });
}

/** What the reader has to know beside the table: how the run went, which `scopeName` says, and the files of `faults` that are not among `files`. */
function notesOf(scopeName: ScopeName | null, faults: readonly Fault[], { files }: Selection): string[] {
  const outside = [...new Set(faults.map((fault) => fault.file).filter((file) => files[file] === undefined))];
  return [
    ...(scopeName === null ? ["No systemd scope can be made here: one fault at a time, with its memory and time watched."] : []),
    ...(outside.length === 0 ? [] : [`Not tried, outside this repository's test selection: ${outside.join(", ")}.`]),
  ];
}
