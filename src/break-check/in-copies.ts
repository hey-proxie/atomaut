/** The faults tried in copies of the checkout, which are gone when the trying ends, however it ends. */
import { execFile } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { present } from "../lib/present.ts";
import { hasSlotHolderBelow } from "../suite-slots/suite-slot-record.ts";
import { slotDirectory } from "../suite-slots/suite-slot-record/slot-folder.ts";
import { MEMORY_ENV, RUN_ENV } from "../ticket-mode/jobserver/budget-arguments.ts";
import { connectJobserver } from "../ticket-mode/jobserver/client.ts";
import { verbatimArguments } from "../ticket-mode/jobserver/command-cap.ts";
import { jobserverSocket } from "../ticket-mode/jobserver/socket.ts";
import { ticketStateDirectoryOf } from "../ticket-mode/jobserver/ticket-state-directory.ts";
import { sliceCgroupOf } from "../ticket-mode/run-scope/commands-limit.ts";
import { RUN_UNIT_ENV } from "../ticket-mode/run-scope/scope.ts";
import { makeCopy, makeRunDirectory, treeOfCopy } from "./copies.ts";
import { CopyUse, readCopyUnder } from "./copy-use.ts";
import type { ReadCopy } from "./copy-use.types.ts";
import { CopyWatch } from "./copy-watch.ts";
import type { Leave } from "./copy-watch.types.ts";
import { FurtherCopies } from "./further-copies.ts";
import { gateOf, gaveWayNotes, tallyOf } from "./give-way.ts";
import type { Gate } from "./give-way.types.ts";
import { leaseOf, whoWaits } from "./give-way-board.ts";
import { heldBy } from "./held-cores.ts";
import type { Held } from "./held-cores.types.ts";
import type { Copied, Copying, CopyTrial, Jobs, Keeping, LookNow, Remaining, Reported, Timing, Trying } from "./in-copies.types.ts";
import type { Fault, OnSettled, Run, Selection, Tried } from "./index.types.ts";
import type { BreakCheckDependencies, Found, Options, Plan } from "./index/command.types.ts";
import type { Journal } from "./index/journal.types.ts";
import type { ScopeName } from "./index/runner.types.ts";
import { isolationOf, unsafeWithoutSandbox } from "./isolation.ts";
import { openJournal } from "./journal.ts";
import { scopeProperties } from "./limited-run.ts";
import { isOwnForm } from "./options.ts";
import { WHOLE_COMMAND } from "./output-verdict.ts";
import { runClock } from "./run-clock.ts";
import { runnerOf } from "./runner.ts";
import { scopeNameOf } from "./scope-name.ts";
import { heldJobs } from "./share.ts";
import { progressWords, reportOf, stoppedWords } from "./table.ts";
import { runTrials } from "./trials.ts";
import type { Team, TrialResults } from "./trials.types.ts";

const MS_PER_MINUTE = 60_000;
const LOOK_EVERY_MS = 5000;
const CGROUPS = "/sys/fs/cgroup";
const MOST_OUTPUT = 64 * 1024 * 1024;
const SIGNALLED_EXIT = 130;
/** The command given after `--` failed or ran no test with no fault, so none was tried. */
const BROKEN_COMMAND_EXIT = 3;
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const JOURNALS = "break-check";
const OUTSIDE_SELECTION = "it is outside this repository's test selection: give the test command after `--`";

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

/** The faults of `found` that an earlier run settled, with what each came to. It copies the checkout to tell, by `dependencies`, whether anything changed since, and runs nothing. */
export async function settledBefore(dependencies: BreakCheckDependencies, found: Found): Promise<Tried[]> {
  const directory = await makeRunDirectory();
  try {
    return await keptIn(dependencies, found, join(directory, "copy-0"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function keptIn(dependencies: BreakCheckDependencies, found: Found, copy: string): Promise<Tried[]> {
  await makeCopy(found.root, copy, { ...found, linked: { packages: [], paths: [] } });
  return keptOf(await journalOf(dependencies, found, copy), found.faults);
}

const keptOf = (journal: Journal, faults: readonly Fault[]): Tried[] => faults.flatMap((fault) => {
  const outcome = journal.outcomeOf(fault);
  return outcome === undefined ? [] : { fault, outcome };
});

/** The journal of the trial of `found`, whose tree `copy` holds, in the state directory `environment` names. */
async function journalOf({ environment }: BreakCheckDependencies, found: Found, copy: string): Promise<Journal> {
  const { root, folder, selector, options } = found;
  const { command, reportName, memoryBytes, isFresh } = options;
  const parts = { root, tree: await treeOfCopy(copy), folder, command, selector: await selectorText(selector), reportName, links: found.linked.paths, memoryBytes };
  return openJournal(join(ticketStateDirectoryOf(environment), JOURNALS), parts, { isFresh });
}

/** The path `selector` and what it says, so that an edit to one outside the checkout starts afresh too. */
const selectorText = async (selector: string | null): Promise<string | null> => (selector === null ? null : `${selector}\n${await readFile(selector, "utf8")}`);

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

/** The selection of the command `options` give: it reaches every file of the `faults`, as one entry. */
function wholeCommandOf({ options, faults }: Plan): Selection {
  const { command, reportName } = options;
  const files = Object.fromEntries(faults.map(({ file }) => [file, [{ test: WHOLE_COMMAND, distance: 0 }]]));
  return { command: present(command, "the test command given after `--`"), bailArguments: [], reportName: reportName ?? "", files, isWholeCommand: true, isByExitCode: reportName === null };
}

/** What the checkout at `root` says, by its own `selector`, of the files of `faults`. */
async function selectionOf({ root, faults }: Plan, selector: string): Promise<Selection> {
  const files = [...new Set(faults.map((fault) => fault.file))];
  const { stdout } = await promisify(execFile)(process.execPath, [selector, root, ...files], { maxBuffer: MOST_OUTPUT });
  return JSON.parse(stdout) as Selection;
}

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

/** What reads the copies, or null where they cannot be looked at: without scopes, which `scopeName` names, or without break-check's own cgroup, beside which theirs are, that `dependencies` says. */
function readerOf({ dependencies, scopeName }: CopyTrial): ReadCopy | null {
  if (scopeName === null) return null;
  const own = dependencies.cgroup?.();
  if (!own) return null;
  const slice = sliceCgroupOf(own);
  return dependencies.shares?.read ?? readCopyUnder(join(CGROUPS, slice));
}

/** What the journal of the `plan`, whose tree the copy `first` holds, leaves to be tried; `dependencies` says where the journal is. */
async function remainingOf({ dependencies, plan }: CopyTrial, first: string): Promise<Remaining> {
  const journal = await journalOf(dependencies, plan, first);
  const before = keptOf(journal, plan.faults);
  const settled = new Set(before.map(({ fault }) => fault));
  return { journal, before, left: plan.faults.filter((fault) => !settled.has(fault)) };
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

/**
 * What runs the jobs of `trial` in the `copies` under `directory`, until `signal` ends them, and, where the copies can be looked at, what starts further ones, as `looked` says. Its runs are held back while the check
 * gives way, which stops the `clock` and says how far it is by `done`.
 */
async function jobsIn(trial: CopyTrial, { directory, copies, looked, signal, clock, done }: Copying): Promise<Jobs> {
  const { dependencies, plan } = trial;
  const held = heldBy({ ...dependencies.shares, environment: dependencies.environment, copies: plan.jobs, say: dependencies.complain });
  const watch = looked === undefined ? undefined : watchOf(trial, held, looked.read);
  const isolations = await Promise.all(copies.map((_, job) => isolationIn(trial, directory, job)));
  const gate = gateIn(trial, held, { signal, clock, done });
  const run = gate.around(runnerIn(trial, { directory, copies, isolations, held, watch, signal }));
  if (looked === undefined || watch === undefined) return { run, gate };
  const further = new FurtherCopies({ plan, directory, tree: looked.tree, copies, isolations, isolationOf: (job) => isolationIn(trial, directory, job), say: dependencies.complain, isWanted: () => !signal.aborted && watch.isWanted(), onRefused: () => watch.refuse() });
  const helpers = { join: (team: Team) => watch.join(team), isWanted: () => watch.isWanted(), prepare: (job: number) => further.prepare(job) };
  return { run, gate, watch, helpers, settle: () => held.settle() };
}

const isolationIn = ({ plan, isSandboxed }: CopyTrial, directory: string, job: number): Promise<string[]> => isolationOf({ ...plan, directory, job, isSandboxed });

/**
 * What holds back the runs of a trial while another run waits for the slot of its `plan` or for its lease, which `dependencies` say and whose cores are `held`. `signal` ends the trials, the `clock` stands while it
 * gives way, and `done` says how far they are.
 */
function gateIn({ dependencies, plan }: CopyTrial, held: Held, { signal, clock, done }: Pick<Copying, "signal" | "clock" | "done">): Gate {
  const { environment, complain } = dependencies;
  const pid = Number(environment[RUN_ENV]?.split(":", 1)[0]);
  const connect = pid > 0 ? async () => connectJobserver(jobserverSocket(ticketStateDirectoryOf(environment))) : null;
  const waiting = whoWaits({ slotFolder: plan.slot.isHeld ? slotDirectory() : null, connect });
  const lease = connect === null ? null : leaseOf(pid, connect, () => hasSlotHolderBelow(slotDirectory(), pid));
  return gateOf({ waiting, slot: plan.slot, lease, shrink: () => held.shrink(), clock, stop: signal, say: complain, done });
}

/** What watches the copies of `trial` as they share the cores `held`, by what `read` says of them; `dependencies` says how often. */
function watchOf({ dependencies }: CopyTrial, held: Held, read: ReadCopy): CopyWatch {
  const { environment, complain, shares = {} } = dependencies;
  const { lookEveryMs = LOOK_EVERY_MS, now = Date.now, every = onTimer } = shares;
  const booked = Number(environment[MEMORY_ENV] ?? 0) / heldJobs(environment);
  return new CopyWatch({ use: new CopyUse({ read, now, everyMs: lookEveryMs }), held, say: complain, bookedBytesPerCore: booked, everyMs: lookEveryMs, every });
}

function onTimer(ms: number, look: LookNow): Leave {
  const timer = setInterval(look, ms);
  return () => clearInterval(timer);
}

/** The runner of a trial in the `copies` under `directory`, whose runs `signal` ends: of its `plan`, by its `selection`, in scopes `scopeName` names, started with `scopeOptions`, each with a part of the cores `held`, through its `isolations`, told to `watch`, over `dependencies`. */
function runnerIn({ dependencies, plan, selection, scopeName, scopeOptions }: CopyTrial, { directory, copies, isolations, held, watch, signal }: Copied): Run {
  return runnerOf({ directory, copies, selection, isolations, folder: plan.folder, takePart: held.take, watch, memoryBytes: plan.options.memoryBytes, scopeName, scopeOptions, control: dependencies.control, signal });
}

/** What the reader has to know beside the table: how the run went, which `scopeName` says, and the files of `faults` that are not among `files`. */
function notesOf(scopeName: ScopeName | null, faults: readonly Fault[], { files }: Selection): string[] {
  const tried = faults.filter((fault) => fault.unrunnable === undefined);
  const outside = [...new Set(tried.map((fault) => fault.file).filter((file) => files[file] === undefined))];
  return [
    ...(scopeName === null ? ["No systemd scope can be made here: one fault at a time, with its memory and time watched."] : []),
    ...(outside.length === 0 ? [] : [`Not tried, outside this repository's test selection: ${outside.join(", ")}.`]),
  ];
}

/** `faults` for a selector's selection of `files`: the worker's own, which `faultsFile` names, all get a row, so one outside the selection is `not-run`. */
function withinSelection(faults: readonly Fault[], { files }: Selection, { faultsFile }: Options): readonly Fault[] {
  if (faultsFile === null) return faults;
  return faults.map((fault) => (files[fault.file] === undefined ? { ...fault, unrunnable: fault.unrunnable ?? OUTSIDE_SELECTION } : fault));
}
