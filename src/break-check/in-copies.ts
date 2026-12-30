/** The faults tried in copies of the checkout, which are gone when the trying ends, however it ends. */
import { rm } from "node:fs/promises";
import { resolve } from "node:path";

import { verbatimArguments } from "../ticket-mode/jobserver/leased-command/command-cap.ts";
import { RUN_UNIT_ENV } from "../ticket-mode/run-scope/scope.ts";
import { makeCopy, makeRunDirectory, treeOfCopy } from "./copies/copies.ts";
import { gaveWayNotes, tallyOf } from "./host-share/give-way.ts";
import type { CopyTrial, Jobs, Keeping, Remaining, Reported, Timing, Trying } from "./in-copies.types.ts";
import { jobsIn, readerOf } from "./in-copies/jobs.ts";
import { notesOf, selectionOf, wholeCommandOf, withinSelection } from "./in-copies/selection.ts";
import { remainingOf } from "./in-copies/settled.ts";
import type { OnSettled, Tried } from "./index.types.ts";
import type { BreakCheckDependencies, Found, Options, Plan } from "./index/command.types.ts";
import type { ScopeName } from "./index/runner.types.ts";
import { unsafeWithoutSandbox } from "./one-run/isolation.ts";
import { scopeProperties } from "./one-run/limited-run.ts";
import { runClock } from "./one-run/run-clock.ts";
import { scopeNameOf } from "./one-run/scope-name.ts";
import { isOwnForm } from "./options.ts";
import { progressWords, reportOf, stoppedWords } from "./table.ts";
import { runTrials } from "./trials.ts";
import type { TrialResults } from "./trials.types.ts";

const MS_PER_MINUTE = 60_000;
const SIGNALLED_EXIT = 130;
/** The command given after `--` failed or ran no test with no fault, so none was tried. */
const BROKEN_COMMAND_EXIT = 3;
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** Try the faults of `plan` over `dependencies`, and print what came of them. A signal ends the runs, and the copies go before this settles. */
export async function trialsOf(dependencies: BreakCheckDependencies, plan: Plan): Promise<number> {
  const stop = new AbortController();
  const stopping = (): void => stop.abort();
  for (const signal of SIGNALS) process.on(signal, stopping);
  const { report, isBroken } = await tryInCopies(dependencies, plan, stop.signal);
  for (const signal of SIGNALS) process.off(signal, stopping);
  if (stop.signal.aborted && !isOwnForm(plan.options)) return SIGNALLED_EXIT;
  dependencies.print(report);
  if (stop.signal.aborted) return SIGNALLED_EXIT;
  return isBroken ? BROKEN_COMMAND_EXIT : 0;
}

/** The report of `tried`, faults that are all settled, with the `options`, `notes` and `choice` of the checkout they are of. */
export const settledReport = ({ options, notes, choice }: Found, tried: readonly Tried[]): string =>
  reportOf({ tried, alreadyFailing: [], problems: [], isEveryRow: options.faultsFile !== null, choice }, options.memoryBytes, notes);

async function tryInCopies(dependencies: BreakCheckDependencies, plan: Plan, stop: AbortSignal): Promise<Reported> {
  const isSandboxed = await dependencies.canSandbox();
  const unsafe = isSandboxed ? [] : await unsafeWithoutSandbox(plan.root, plan.faults);
  const faults = plan.faults.filter((fault) => !unsafe.includes(fault.file));
  const prepared = await preparedOf(dependencies, { ...plan, faults });
  const within = withinSelection(faults, prepared.selection, plan.options);
  const results = await triedIn({ ...prepared, plan: { ...prepared.plan, faults: within }, isSandboxed }, stop);
  const notes = [...plan.notes, ...unsandboxedNotes(unsafe), ...notesOf(prepared.scopeName, within, prepared.selection), ...gaveWayNotes(results.gaveWay)];
  const stopped = stop.aborted && isOwnForm(plan.options) ? [stoppedWords({ done: results.tried.length, total: faults.length, isFresh: plan.options.isFresh })] : [];
  const report = reportOf({ ...results, isEveryRow: plan.options.faultsFile !== null, choice: plan.choice }, plan.options.memoryBytes, [...notes, ...stopped]);
  return { report, isBroken: results.broken !== undefined };
}

/** What `plan` is tried with over `dependencies`: the selection, the scopes, and one job where there are none. */
async function preparedOf(dependencies: BreakCheckDependencies, plan: Plan): Promise<Omit<CopyTrial, "isSandboxed">> {
  const selection = plan.selector === null ? wholeCommandOf(plan) : await selectionOf(plan, plan.selector);
  const scopeName = await scopeNames(dependencies, plan.options);
  const jobs = scopeName === null ? 1 : plan.jobs;
  const scopeOptions = scopeName === null ? [] : await verbatimArguments(dependencies.canScope);
  return { dependencies, plan: { ...plan, jobs }, selection, scopeName, scopeOptions };
}

/** Try the faults of `trial` in copies under a directory of this run's own, which is gone afterwards, until `stop` says so. */
async function triedIn(trial: CopyTrial, stop: AbortSignal): Promise<TrialResults> {
  const directory = await makeRunDirectory();
  try {
    return await tried(trial, directory, stop);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const unsandboxedNotes = (unsafe: readonly string[]): string[] =>
  (unsafe.length === 0 ? [] : [`No bubblewrap sandbox can be made here: not tried, since their tests could act on this host: ${unsafe.join(", ")}.`]);

/** Where `canScope` says a scope holds both limits, `memoryBytes` among them, the name of each run's scope, in the run `environment` names and beside the scope `cgroup` says this process is in; else null. */
async function scopeNames({ canScope, environment, cgroup }: BreakCheckDependencies, { memoryBytes }: Options): Promise<ScopeName | null> {
  if (!(await canScope(scopeProperties({ memoryBytes, timeLimitMs: MS_PER_MINUTE })))) return null;
  const run = { unit: environment[RUN_UNIT_ENV], since: Date.now(), pid: process.pid, cgroup: cgroup?.() ?? "" };
  return (count) => scopeNameOf(run, count);
}

/** The faults of `trial` that are still to be tried in copies under `directory`, until `stop` says so, beside those an earlier run settled. */
async function tried(trial: CopyTrial, directory: string, stop: AbortSignal): Promise<TrialResults> {
  const { plan } = trial;
  const first = resolve(directory, "copy-0");
  await makeCopy(plan.root, first, plan);
  const read = readerOf(trial);
  const looked = read === null ? undefined : { read, tree: await treeOfCopy(first) };
  const trying = { directory, stop, looked };
  return isOwnForm(plan.options) ? resumed(trial, trying, await remainingOf(trial, first)) : triedInCopies(trial, trying);
}

/** Try what is `left` of `trial` as `trying` says, keeping each in the `journal` and saying how far it is; answer them with those settled `before`. */
async function resumed(trial: CopyTrial, trying: Trying, { journal, before, left }: Remaining): Promise<TrialResults> {
  const { dependencies, plan } = trial;
  const jobs = Math.max(1, Math.min(plan.jobs, left.length));
  const settled = [...before];
  const onSettled = keeping({ journal, settled, stop: trying.stop, say: (underWay = jobs) => dependencies.complain(progressWords(settled.length, plan.faults.length, underWay)) });
  const results = await triedInCopies({ ...trial, plan: { ...plan, jobs, faults: left } }, { ...trying, onSettled, settledBefore: before.length });
  const all = new Map((trying.stop.aborted ? settled : [...before, ...results.tried]).map((each) => [each.fault, each]));
  return { ...results, tried: plan.faults.flatMap((fault) => all.get(fault) ?? []) };
}

/** What is done with each fault as it settles, until `stop` says so: it is kept in the `journal` and among the `settled`, and `say` tells how far the run is. */
function keeping({ journal, settled, stop, say }: Keeping): OnSettled {
  return (each, underWay) => {
    if (stop.aborted) return;
    journal.keep(each);
    settled.push(each);
    say(underWay);
  };
}

/** One copy for each job of `trial` beside the first under `directory`, and its faults tried in them; `trying` says where, and what stops them. */
async function triedInCopies(trial: CopyTrial, trying: Trying): Promise<TrialResults> {
  const { plan, selection } = trial;
  if (plan.faults.length === 0) return { tried: [], alreadyFailing: [], problems: [] };
  const copies = Array.from({ length: plan.jobs }, (_, job) => resolve(trying.directory, `copy-${job}`));
  for (const copy of copies.slice(1)) await makeCopy(plan.root, copy, plan);
  const faults = plan.faults.filter((fault) => fault.unrunnable !== undefined || selection.files[fault.file] !== undefined);
  return timedTrials(trial, { ...trying, copies, faults });
}

/**
 * Try the `faults` of `trial` in the `copies` under `directory` until the run's time ends or `stop` says so; `onSettled` is told of each, `settledBefore` of them (`earlier`) were settled by an earlier run, and `looked` is there where
 * the copies are looked at.
 */
async function timedTrials(trial: CopyTrial, { directory, copies, faults, stop, looked, onSettled, settledBefore: earlier = 0 }: Timing): Promise<TrialResults> {
  const { plan, selection } = trial;
  const deadline = plan.since + plan.options.minutes * MS_PER_MINUTE;
  const clock = runClock();
  const { counted, done } = tallyOf(earlier, earlier + faults.length, onSettled);
  const jobs = await jobsIn(trial, { directory, copies, looked, signal: AbortSignal.any([stop, clock.signalAt(deadline)]), clock, done });
  const now = (): number => (stop.aborted ? Infinity : clock.now());
  const results = await runTrials({ faults, tests: selection.files, changed: new Set(plan.changed), isWholeCommand: selection.isWholeCommand, jobs: plan.jobs, deadline, now, run: jobs.run, onSettled: counted, helpers: jobs.helpers });
  return ended(jobs, results);
}

/** The `results` of a trial, with what the looks of its `watch` saw and how often its `gate` gave way, once `settle` has left the lease as it was named. */
async function ended({ settle, watch, gate }: Jobs, results: TrialResults): Promise<TrialResults> {
  await settle?.();
  return { ...results, gaveWay: gate.gaveWay(), ...(watch !== undefined && { waits: watch.waits() }) };
}
