// @ts-check
/**
 * `atomaut budget [--json]`, `budget acquire`, `budget release <lease>`, `budget share` and `budget run --name=<what> -- <command>`: the client of the jobserver's socket, for runs and for a person's shell.
 *
 * `run` PUTS A RUN'S COMMAND IN A SCOPE OF ITS OWN where `systemd-run` works, inside the slice the caller is in, so the board counts what it takes and learns it under the command's name. THE COMMAND IS HELD TO ITS
 * LEASE AND SOME HEADROOM (`command-cap.ts`, HEY-294), which narrows HEY-143's removal of every cap: only a command that was granted a figure is held, and to that figure plus headroom. In a run it also gets no session
 * bus (`session-bus.ts`), so a browser it starts stays in the scope. A
 * `run` inside a `run` is REFUSED at once (HEY-223): each level is a live process waiting on its child, so a child that re-launches itself under `run` grew a chain without bound (537 levels, 1,078 processes, the host
 * unreachable). The child is told it is inside a run by `ATOMAUT_BUDGET_RUN=<pid>:<name>`.
 *
 * IN A REVIEW, whose sandbox can start no scope, the command is held by the review's own cap (HEY-610, `review-cap/`): it starts with the highest out-of-memory score, and one that is stopped for memory is told so.
 *
 * A FIXED COMMAND'S SCOPE STARTS WITH A CPU QUOTA OF ONE CORE A JOB (HEY-477), so a program that sizes itself from the machine sees its share; the board sets it again at each look (`cpu-limits/`). An elastic
 * command starts without one, so that a pool sized at its start can still grow. THE SCOPE OF A CHECK ALSO GETS A LOW CPU WEIGHT (HEY-501, `yielding.ts`), so it yields a busy core to a reading or a measurement.
 */
import { HERDR_UNIT } from "../../install/herdr/herdr-place.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { refuseUnknownFlags } from "../../lib/cli-flags.ts";
import { NO_SESSION_BUS, SESSION_BUS_ENV } from "../../lib/processes/session-bus.ts";
import { isNamedFilesRun } from "../../suite-slots/named-files.ts";
import { reasonOfWait } from "../../suite-slots/suite-slot-wait-report.ts";
import { unleasedHolderWords } from "../../suite-slots/unleased-holders.ts";
import { RUN_SCOPE } from "../host-memory/reading.ts";
import { cappedCommandOf, reviewCapOf, uncappedInReviewWords } from "../review-cap/capped-command.ts";
import { unitNameOfCgroup } from "../run-scope/commands-limit.ts";
import { REVIEWER_UNIT } from "../run-scope/cut-off-sandboxes.ts";
import { RUN_UNIT_ENV } from "../run-scope/scope.ts";
import { BYTES_PER_GB, gigabytes } from "./budget.ts";
import { CORES_ENV, JOBS_ENV, MEMORY_ENV, ownArguments, requestOf, RUN_ENV, RUN_NAMESPACE_ENV, SHARE_ENV } from "./budget-arguments.ts";
import type { Answered, Asking, Capping, Killed, Scope, Shared, SuiteWaitNoted, Told, Verb } from "./budget-command.types.ts";
import { liveDependencies } from "./budget-host.ts";
import { LOCAL_LEASE, NOT_ANSWERING, onConnection, shareOf } from "./budget-share.ts";
import type { Refused } from "./budget-share.types.ts";
import { isUnderRun, shareVerb } from "./budget-share-verb.ts";
import { givingBackWords } from "./called-back.ts";
import { capArguments, capOf, isOomKilled, oomCountOf, stoppedWords, uncappedOomWords, uncappedWords, UNSCOPED_OOM_SCORE, verbatimArguments } from "./command-cap.ts";
import { commandKeyOf } from "./command-key.ts";
import { holderWords, smallWords } from "./elastic.ts";
import { heldBackWords } from "./held-back.ts";
import { idleCoresWords } from "./idle-cores.ts";
import type { Ask, BudgetRequest, CommandDependencies, LeaseAsk, NextAllowed, Share, ShareTold, StoppedAsk } from "./index.types.ts";
import type { StopRest } from "./interrupted-command.types.ts";
import { bookedCoresWords, learntLineWords } from "./learnt-cores.ts";
import { bookedLine } from "./lease-memory.ts";
import { oneProcessCommand, pastWrappers } from "./one-process.ts";
import { watchOutput } from "./output-loss.ts";
import { parkedWords } from "./parking.ts";
import { waitingLine } from "./waiting.ts";
import { isBreakCheck, isYielding, YIELDING_PROPERTIES } from "./yielding.ts";

const USAGE = [
  "usage: atomaut budget [--json]",
  "       atomaut budget acquire --name=<what> [--jobs=<n> [--min-jobs=<n>]] [--memory=<size>] [--wait]",
  "       atomaut budget release <lease>",
  "       atomaut budget run --name=<what> [--jobs=<n> [--min-jobs=<n>]] [--memory=<size>] [--single | --elastic | --wide | --suite] -- <command>",
  "       atomaut budget share --running=<n> [--jobs=<n>]",
  "       atomaut budget [<verb>] --help",
  "--min-jobs with --elastic, or around a break check, which it makes elastic, is what the lease gives cores back down to while something waits.",
  "--wide is for a test suite that a script or a shell starts: it starts all its workers, and its CPU quota follows the cores it holds. A test run named on the command line does so by itself.",
  "--suite is for a test suite: it starts on 3 cores or more, never under them, in the order suites asked, and on no host under pressure. It implies --wide.",
  "run gives one core to a command it knows runs one process at a time, when it is given no --jobs, --min-jobs, --single or --elastic.",
].join("\n");

const HELP_FLAGS = new Set(["--help", "-h"]);

const FLAGS = ["--json", "--wait", "--single", "--elastic", "--wide", "--suite", "--name=", "--jobs=", "--min-jobs=", "--memory=", "--running=", "--help", "-h"];

/** What Python 3.13 and later answers `os.cpu_count()` with, since it reads no quota. */
const PYTHON_CPUS_ENV = "PYTHON_CPU_COUNT";

const REFUSED_EXIT = 1;
const USAGE_EXIT = 2;
/** How a command ends that SIGKILL ended, as the kernel ends one past its memory cap. */
const KILLED_EXIT = 137;
/** How a command ends that SIGTERM ended, as systemd's can one whose scope had a process killed for memory. */
const TERMINATED_EXIT = 143;

/** `argv` as the shell gave it: a flag of `budget`'s own that it does not read is refused, and the command after `--` keeps its flags. */
export async function runFromShell(argv: readonly string[]): Promise<void> {
  refuseUnknownFlags(FLAGS, { entry: new URL("../../commands/ticket-mode/jobserver/budget-cli.ts", import.meta.url).href, command: "atomaut budget", argv: [...ownArguments(argv)] });
  const isRunning = ownArguments(argv).find((each) => !each.startsWith("-")) === "run";
  process.exitCode = await main(argv, liveDependencies(process.env, isRunning ? watchOutput() : undefined));
}

/** The command on `argv` over `dependencies`; answers its exit code. */
export async function main(argv: readonly string[], dependencies: CommandDependencies = liveDependencies()): Promise<number> {
  if (isAskingHelp(argv)) return help(dependencies);
  const request = requestOf(argv);
  if (typeof request === "string") return usage(dependencies, request);
  const [verb] = request.words;
  if (verb === undefined) return show(dependencies, request);
  const act = VERBS[verb];
  return act === undefined ? usage(dependencies, `${verb} is not a verb of budget`) : act(dependencies, request);
}

/** Whether `argv` asks for the usage: a help flag before `--`, but not beside a `run` whose command has no `--` before it, since the flag may then be the command's. PURE. */
function isAskingHelp(argv: readonly string[]): boolean {
  const own = ownArguments(argv);
  const [verb, ...more] = own.filter((each) => !each.startsWith("-"));
  return own.some((each) => HELP_FLAGS.has(each)) && !(verb === "run" && more.length > 0);
}

/** `--help`, over `dependencies`: the usage on stdout, with nothing asked of the board. */
function help(dependencies: CommandDependencies): number {
  dependencies.out(USAGE);
  return 0;
}

/** `atomaut budget`, over `dependencies`: the budget as the board gives it, or this machine's estimate, as `json` when that is asked. Its jobs are no more than a gigabyte of its memory each (HEY-246). */
async function show(dependencies: CommandDependencies, { json }: BudgetRequest): Promise<number> {
  const asked = withoutHeld(await currentBudget(dependencies));
  const jobs = asked.jobs === 0 ? 0 : Math.max(1, Math.min(asked.jobs, Math.floor(asked.memoryBytes / BYTES_PER_GB)));
  const holders = dependencies.unleasedHolders?.() ?? [];
  const budget = { ...asked, jobs, ...(holders.length > 0 && { unleasedHolders: holders }) };
  dependencies.out(json ? JSON.stringify(budget) : budgetWords(budget));
  return 0;
}

/** `answer` without what is held, which the script that reads the host asks for and `budget --json` never printed. PURE. */
function withoutHeld(answer: Answered): Answered {
  const kept = Object.entries(answer).filter(([key]) => key !== "held");
  return Object.fromEntries(kept) as Answered;
}

/** The budget of the caller of `dependencies` as the board gives it, else this machine's estimate, noted as that. */
async function currentBudget(dependencies: CommandDependencies): Promise<Answered> {
  const asked = await attemptAsync(() => onConnection(dependencies, (client) => client.budget(dependencies.pid)));
  return asked.ok ? asked.value : { ...(await dependencies.local()), note: NOT_ANSWERING };
}

/** A budget's `jobs`, `memoryBytes` and `state` on one line, then its `reason`, a line for each `small` lease, each one `heldBack` by its CPU quota, of `learnt`, `idleCores`, `parked` or `givingBack` cores, of `unleasedHolders` of a suite slot and each ask that is `waiting`, then its `note` when it has one. The `leases` say what each has booked and uses. PURE. */
function budgetWords({ jobs, memoryBytes, state, reason, note, small = [], waiting = [], heldBack = [], idleCores = [], parked = [], givingBack = [], leases = [], learnt = [], unleasedHolders = [] }: Answered): string {
  const figures = `jobs=${jobs} memory=${gigabytes(memoryBytes).replace(" ", "")} state=${state ?? "unread"}`;
  const held = small.map((lease) => `${lease.name} (${holderWords(lease)}) ${smallWords(lease)}`);
  return [figures, reason, ...held, ...heldBack.map(heldBackWords), ...learnt.map(learntLineWords), ...idleCores.map(idleCoresWords), ...givingBack.map(givingBackWords), ...parked.map(parkedWords), ...unleasedHolders.map(unleasedHolderWords), ...leases.map(bookedLine), ...waiting.map(waitingLine), ...(note === undefined ? [] : [note])].join("\n");
}

/** `budget acquire`, over `dependencies`: a lease that outlives this process, its id on stdout, for what `request` names. */
async function acquire(dependencies: CommandDependencies, request: BudgetRequest): Promise<number> {
  const { name, wait } = request;
  if (name === undefined || name === "") return usage(dependencies, "acquire needs --name=<what>");
  const refusal = refusedFlag(request);
  if (refusal !== null) return usage(dependencies, refusal);
  const share = await namedWait(dependencies, () => shareOf(dependencies, { ...askOf(dependencies, request, name), wait, detached: true }));
  if ("refused" in share) return refused(dependencies, share.refused);
  dependencies.err(shareWords(share, askOf(dependencies, request, name)));
  dependencies.out(share.lease);
  share.close();
  return 0;
}

/** Why `acquire` does not take one of the flags `elastic`, `suite` and `wide`, or null. PURE. */
function refusedFlag({ elastic, wide, suite }: BudgetRequest): string | null {
  if (elastic) return "acquire takes no --elastic: no process of it stays to ask again";
  if (suite === true) return "acquire takes no --suite: it is for a command that budget run runs";
  return wide === true ? "acquire takes no --wide: it has no scope whose quota could hold it" : null;
}

/** The request for `name` of the process `pid` of `dependencies`, with the `jobs`, `minJobs` and `memoryBytes` named, as one process's `single` total when that is asked (HEY-249), or `elastic` (HEY-291). PURE. */
function askOf({ pid }: CommandDependencies, { jobs, minJobs, memoryBytes, single, elastic }: BudgetRequest, name: string): Ask {
  return { pid, name, ...(single && { single }), ...(elastic && { elastic }), ...(jobs !== undefined && { jobs }), ...(minJobs !== undefined && { minJobs }), ...(memoryBytes !== undefined && { memoryBytes }) };
}

/** The answer of `ask`, with the wait for it named by `leaseWait` to the suite slot this process may run in, so it is not taken for idle (HEY-506). */
async function namedWait<T>({ leaseWait }: CommandDependencies, ask: LeaseAsk<T>): Promise<T> {
  const answered = await leaseWait?.();
  try {
    return await ask();
  } finally {
    await answered?.();
  }
}

/** A share that no cap is said for, as one `acquire` takes. */
const UNCAPPED: Capping = { isCapped: false };

/** What a lease booked at less than it may use (`bookedBytes` under `memoryBytes`), taken for `ask`, is told: what it may use, that it is stopped past its cap when it `isCapped`, and, for one that named no memory and has a scope (`goesBack`), that what it does not use goes back; for one booked at all of it, nothing but that it is stopped past that, when its `isLimitBooked` (HEY-446, HEY-525, HEY-560). PURE. */
const bookedWords = ({ memoryBytes, bookedBytes, isLimitBooked }: Share, ask: Ask, { isCapped, goesBack }: Capping): string => {
  if (bookedBytes === undefined) return isLimitBooked === true && isCapped ? " (stopped past what it booked)" : "";
  const stopped = isCapped ? `, stopped past ${gigabytes(capOf(memoryBytes))}` : "";
  if (ask.memoryBytes !== undefined) return ` (${gigabytes(memoryBytes)} named; booked at its measured peak${stopped})`;
  const back = goesBack === true ? "; what it does not use goes back" : "";
  return ` (no --memory named: may use ${gigabytes(memoryBytes)}${stopped}${back})`;
};

/** What the `share` granted for what `ask` names, `capping` saying whether it is held to a cap: its `jobs` and `memoryBytes`, and when fewer jobs than it declared are granted, how many it asked and either, on a `coreCut`, the cores that were free (HEY-306) or what each job takes, so the command knows the number it may use (HEY-246). PURE. */
function shareWords(share: Share, ask: Ask, capping: Capping = UNCAPPED): string {
  const { jobs, coreCut, workers } = share;
  if (workers !== undefined) return wideWords(share, workers, { ask, capping });
  const booked = share.bookedBytes ?? share.memoryBytes;
  const granted = `budget: ${jobs} jobs, ${gigabytes(booked)} for ${ask.name}${bookedWords(share, ask, capping)}`;
  if (ask.elastic === true) return `${granted} (elastic: ask again with atomaut budget share --running=<n>)`;
  if (ask.jobs === undefined || jobs >= ask.jobs) return granted;
  if (coreCut === true) return `${granted} (${ask.jobs} asked; ${jobs} core${jobs === 1 ? "" : "s"} free: start at most $${JOBS_ENV})`;
  const each = (ask.memoryBytes === undefined ? share.memoryBytes : booked) / jobs;
  return `${granted} (${ask.jobs} asked; memory fits ${jobs} at ${gigabytes(each)} each: start at most $` + JOBS_ENV + ')';
}

/** What a wide `share` of `workers` granted for the `ask` says: the cores it has now and the jobs it starts, `capping` saying whether it is held to a cap (HEY-528). PURE. */
function wideWords(share: Share, workers: number, { ask, capping }: Told): string {
  const { jobs } = share;
  const asked = ask.jobs === undefined || workers >= ask.jobs ? "" : ` of ${ask.jobs} asked, as many as memory fits`;
  const granted = `budget: ${jobs} core${jobs === 1 ? "" : "s"} now of ${workers}, ${gigabytes(share.bookedBytes ?? share.memoryBytes)} for ${ask.name}${bookedWords(share, ask, capping)}`;
  return `${granted} (starts ${workers} jobs${asked}; the board gives it more cores as they come free)`;
}

/** `budget release <lease>`, over `dependencies`, with the lease among `words`. A board that does not answer holds no lease any more. */
async function release(dependencies: CommandDependencies, { words }: BudgetRequest): Promise<number> {
  const [, lease, ...more] = words;
  if (lease === undefined || more.length > 0) return usage(dependencies, "release needs one lease");
  if (lease === LOCAL_LEASE) return 0;
  const asked = await attemptAsync(() => onConnection(dependencies, (client) => client.release(lease)));
  if (asked.ok) return asked.value.ok ? 0 : refused(dependencies, asked.value.reason ?? `no lease ${lease}`);
  dependencies.err("budget: board not answering, so it holds no lease to release");
  return 0;
}

/** `budget share`, over `dependencies`, for what `request` names: the jobs an elastic command may have under way now. */
async function share(dependencies: CommandDependencies, request: BudgetRequest): Promise<number> {
  const { running } = request;
  if (running === undefined) return usage(dependencies, "share needs --running=<n>");
  if (!isUnderRun(dependencies.env)) return refused(dependencies, "share is asked by a command inside budget run, and this is none");
  return shareVerb(dependencies, { ...request, running });
}

/** `budget run`, over `dependencies`: take a share for what `request` names, run its command with it, and give the share back when it ends. */
async function run(dependencies: CommandDependencies, request: BudgetRequest): Promise<number> {
  const { name, command } = request;
  if (name === undefined || name === "" || command.length === 0) return usage(dependencies, "run needs --name=<what> and a command after --");
  const clash = clashOf(request);
  if (clash !== null) return usage(dependencies, clash);
  const outer = outerRun(dependencies.env);
  if (outer !== null) return nested(dependencies, outer);
  return runShared(dependencies, await sharedOf(dependencies, request, name));
}

/** Why the flags of `request`, its `elastic`, `single`, `wide` and `suite`, do not go together, or null. PURE. */
function clashOf({ elastic, single, wide, suite }: BudgetRequest): string | null {
  if (elastic && single) return "--elastic and --single do not go together: a single process has no items to ask between";
  const isResized = elastic || single;
  if (suite === true && isResized) return "--suite goes with neither --elastic nor --single";
  return wide === true && isResized ? "--wide goes with neither --elastic nor --single" : null;
}

/** What `request` runs under `name` over `dependencies`: its ask, sized for its command, and the scope it gets. */
async function sharedOf(dependencies: CommandDependencies, request: BudgetRequest, name: string): Promise<Shared> {
  const { command, elastic } = request;
  const unit = runUnitOf(dependencies);
  const oneProcess = isNamingNoCores(request) ? oneProcessCommand(command) : null;
  const scope = await scopeFor(dependencies, unit);
  const sized = await asked(dependencies, asSized(request, oneProcess, dependencies.cwd()), { name, scope });
  const ask = isLearningCores(request, oneProcess) ? { ...sized, learnCores: true } : sized;
  const isReview = unit?.startsWith(REVIEWER_UNIT) === true;
  return { ask, command, inRun: unit !== null, scope, ...(isReview && { isReview: true as const }), ...(oneProcess !== null && { oneProcess }), ...(elastic && { askedElastic: true as const }) };
}

/** What is asked for `sized`, over `dependencies`, under `name`: wide when it has a `scope` and may start so (HEY-528), or is a suite's, which lends what it holds above its least with a scope or without (HEY-552); with what its command is. */
async function asked(dependencies: CommandDependencies, sized: BudgetRequest, { name, scope }: Asking): Promise<Ask> {
  const key = await commandKeyOf(sized.command, dependencies);
  const canBeWide = scope !== null || sized.suite === true;
  const wide = canBeWide && isStartingWide(sized) ? { wide: true as const } : {};
  const suite = sized.suite === true ? { suite: true as const, askedAt: dependencies.now() } : {};
  return { ...askOf(dependencies, sized, name), ...wide, ...suite, ...(key !== undefined && { command: key }) };
}

/** `request` as its lease is sized, run from `cwd`: one core for a command read as `oneProcess`; else elastic when it asked for that, or when its `command` is a break check that names `minJobs`, so it can give the other cores back (HEY-526); and a suite's when its command is one. */
const asSized = (request: BudgetRequest, oneProcess: string | null, cwd: string): BudgetRequest => {
  if (oneProcess !== null) return { ...request, single: true };
  const { elastic, minJobs, command } = request;
  const sized = { ...request, elastic: elastic || (minJobs !== undefined && isBreakCheck(command)) };
  return !sized.elastic && !sized.single && isSuiteCommand(command, cwd) ? { ...sized, wide: true, suite: true } : sized;
};

/** Whether `command`, run from `cwd`, is a test suite: a test run that is not one of a few named test files, and that does run tests, as a `--plan` of them does not (HEY-552). */
const isSuiteCommand = (command: readonly string[], cwd: string): boolean => isTestRun(command) && !command.includes("--plan") && !isNamedFilesRun(pastWrappers(command) ?? command, { cwd });

/** Whether the command of `request`, which has a scope, may start more workers than it is given cores (HEY-528): a test run, or one that passed `--wide`, unless it is held to what it starts with. PURE. */
function isStartingWide(request: BudgetRequest): boolean {
  const { wide, command } = request;
  if (isHeldToStart(request)) return false;
  return wide === true || isTestRun(command);
}

/** Whether the lease of `request` is one `elastic` or `single` process's, or asks for all its `jobs` or none, its `minJobs` naming as many. PURE. */
function isHeldToStart({ elastic, single, jobs, minJobs }: BudgetRequest): boolean {
  if (elastic || single) return true;
  return minJobs !== undefined && minJobs === jobs;
}

/** Whether `command` is a test run: one that yields a busy core and is no break check, which shares its cores out itself. PURE. */
const isTestRun = (command: readonly string[]): boolean => isYielding(command) && !isBreakCheck(command);

/** Whether a request names none of `jobs`, `minJobs`, `single` and `elastic`, so the command may be read for the cores it needs (HEY-434). PURE. */
const isNamingNoCores = ({ jobs, minJobs, single, elastic }: BudgetRequest): boolean => jobs === undefined && minJobs === undefined && !single && !elastic;

/** Whether the lease of a request, whose command was read as `oneProcess` or not, may be booked at the cores its command was seen to use (HEY-581): its caller named no `jobs`, `single`, `elastic`, `wide` or `suite`, and its `command` is no break check. It is judged by what the caller named, so a suite read as one from its command is included. PURE. */
const isLearningCores = ({ jobs, single, elastic, wide, suite, command }: BudgetRequest, oneProcess: string | null): boolean => jobs === undefined && !single && !elastic && wide !== true && suite !== true && oneProcess === null && !isBreakCheck(command);

/** Why the command read as `oneProcess` was given one core, and what asks for more; nothing for a command not read as one. PURE. */
const oneCoreWords = (oneProcess: string | undefined): string =>
  oneProcess === undefined ? "" : ` (${oneProcess} runs one process at a time, so it has one core: pass --jobs=<n> for more)`;

/** How the `budget run` that `environment` is inside is named (` <name> (pid <N>)`), or null when it is inside none. A parent of an earlier release set only `JOBS_ENV`. PURE. */
function outerRun(environment: NodeJS.ProcessEnv): string | null {
  const marker = environment[RUN_ENV];
  if (marker !== undefined) {
    const colon = marker.indexOf(":");
    return colon === -1 ? ` (${RUN_ENV}=${marker})` : ` ${marker.slice(colon + 1)} (pid ${marker.slice(0, colon)})`;
  }
  return environment[JOBS_ENV] === undefined ? null : ` (${JOBS_ENV} is set)`;
}

/**
 * The unit of the run `dependencies` is in, or null for none. A pane `openCappedPane` opened names it in `env`, and an empty name means no run. A reviewer's pane names none, so its `cgroup` is asked.
 */
function runUnitOf({ env, cgroup }: CommandDependencies): string | null {
  const named = env[RUN_UNIT_ENV];
  if (named !== undefined) return named || null;
  return RUN_SCOPE.exec(unitNameOfCgroup(cgroup() ?? ""))?.[1] ?? null;
}

/**
 * The scope a command of `dependencies` in the run `unit` gets, or null for none: outside a run, where the board would not see it and herdr's restart would stop a person's command, and where `systemd-run` makes no scope. A
 * `systemd-run` that refuses a cap on a scope (systemd before 253 takes no `OOMPolicy` there) still makes the scope, uncapped.
 */
async function scopeFor(dependencies: CommandDependencies, unit: string | null): Promise<Scope | null> {
  if (unit === null) return null;
  const name = scopeName(dependencies, unit);
  const isCapped = await dependencies.canScope(capArguments(capOf(0)));
  if (!isCapped && !(await dependencies.canScope([]))) return null;
  return { name, isCapped, verbatim: await verbatimArguments(dependencies.canScope) };
}

/** The name of the scope a command of the run `unit` gets: the unit, then the time `now` and this process's `pid`. */
const scopeName = ({ now, pid }: CommandDependencies, unit: string): string => `${unit}-cmd-${now()}${pid}.scope`;

/** Take the share for what `shared` asks over `dependencies`, run its command with it, and give it back. */
async function runShared(dependencies: CommandDependencies, shared: Shared): Promise<number> {
  const { ask, scope } = shared;
  const share = await namedWait(dependencies, () => shareWhenFree(dependencies, shared));
  if ("refused" in share) return refused(dependencies, share.refused);
  dependencies.err(shareWords(share, ask, { isCapped: scope?.isCapped === true, goesBack: scope !== null }) + oneCoreWords(shared.oneProcess));
  if (share.learnt !== undefined) dependencies.err(`budget: ${bookedCoresWords(share.jobs, share.learnt)}`);
  sayUncapped(dependencies, shared);
  return underShare(dependencies, share, shared);
}

/** The share of what `shared` asks over `dependencies`, waited for: the `ask`, in its `scope` when it has one. */
async function shareWhenFree(dependencies: CommandDependencies, { ask, scope }: Shared): Promise<Share | Refused> {
  const asked: Ask = { ...ask, ...(scope !== null && { scope: scope.name }), wait: true, capsApart: true };
  return ask.suite === true ? await suiteShare(dependencies, asked) : await shareOf(dependencies, asked);
}

/** The share of `asked`, a suite's, over `dependencies`: its wait is recorded for those who read who waits, once the board says it waits, and in the log of waits once it is over (HEY-552). */
async function suiteShare(dependencies: CommandDependencies, asked: Ask): Promise<Share | Refused> {
  const wait: SuiteWaitNoted = {};
  try {
    return await shareOf(dependencies, asked, (reason) => {
      wait.over ??= dependencies.suiteWait?.(reason, async () => await reasonOfWait(dependencies.connect, asked.pid));
    });
  } finally {
    wait.over?.();
  }
}

/** Say on the stderr of `dependencies` what holds the command of `shared` to memory, when it is in a run and has no scope that does. */
function sayUncapped(dependencies: CommandDependencies, shared: Shared): void {
  const { ask, inRun, scope } = shared;
  if (inRun && scope === null) dependencies.err(`budget: ${ask.name} gets no scope here, so ${reviewCapOf(dependencies, shared) === null ? "it runs without a memory cap" : "this review's memory cap holds it"}`);
  if (scope?.isCapped === false) dependencies.err(`budget: ${ask.name} gets no memory cap here: systemd-run refuses one`);
}

/** Run the `command` over `dependencies`, in its `scope`, with what `share` holds and the marker of the run `ask` names, and close the share however it ends; `shared` is what was asked. */
async function underShare(dependencies: CommandDependencies, share: Share, shared: Shared): Promise<number> {
  try {
    return await runHeld(dependencies, share, shared);
  } finally {
    share.close();
  }
}

/** Run the `command` over `dependencies` with the environment of `share`, in its `scope` when it has one, held to the share's memory, and say why it was killed when it was; `shared` is what was asked. */
async function runHeld(dependencies: CommandDependencies, share: Share, shared: Shared): Promise<number> {
  const review = cappedCommandOf(dependencies, shared);
  const oomBefore = sliceOomCount(dependencies);
  const ended = await runCommand(dependencies, share, shared);
  const stoppedInReview = review?.stopWords(shared.ask.name, share, ended) ?? null;
  if (stoppedInReview !== null) return stoppedFor(dependencies, stoppedInReview);
  const code = (await isTerminatedForMemory(dependencies, shared.scope, ended)) ? KILLED_EXIT : ended;
  if (code === KILLED_EXIT) dependencies.err(await killedWords(dependencies, share, { ...shared, oomBefore, isTerminated: code !== ended }));
  return code;
}

/** Say over `dependencies` the `line` of a command that was stopped for memory, and answer its exit code. */
function stoppedFor(dependencies: CommandDependencies, line: string): number {
  dependencies.err(line);
  return KILLED_EXIT;
}

/** Start over `dependencies` the command of `shared`, in its `scope` when it has one, with what `share` holds; one of a run with no scope is the first the kernel stops for memory. Answers how it ended. */
function runCommand(dependencies: CommandDependencies, share: Share, shared: Shared): Promise<number> {
  const { ask, command, inRun, scope } = shared;
  const environment = environmentUnder(dependencies, share, shared);
  if (scope === null) return dependencies.run(command, environment, inRun ? { oomScore: UNSCOPED_OOM_SCORE } : {});
  const cap = scope.isCapped ? capArguments(share.isLimitBooked === true ? share.memoryBytes : capOf(share.memoryBytes)) : [];
  const argv = scoped(scope, [...cap, ...quotaArguments(ask, share.workers ?? share.jobs), ...weightArguments(shared)], command);
  return dependencies.run(argv, environment, { stopRest: stopOf(dependencies, scope) });
}

/** What kills, over `dependencies`, what an interrupt left in `scope`: one that is gone, or a manager that refuses, leaves nothing more to do. */
const stopOf = (dependencies: CommandDependencies, scope: Scope): StopRest => () => attemptAsync(() => dependencies.systemctl(["kill", "--signal=SIGKILL", scope.name]));

/** Whether the command that `ended` in `scope` was ended by the SIGTERM of a stop for memory, read over `dependencies`. */
async function isTerminatedForMemory(dependencies: CommandDependencies, scope: Scope | null, ended: number): Promise<boolean> {
  return ended === TERMINATED_EXIT && scope !== null && (await isOomKilled(dependencies, scope.name));
}

/** The `oom` count of the parent slice as `sliceMemoryEvents` reads it now, or null. */
const sliceOomCount = ({ sliceMemoryEvents }: CommandDependencies): number | null => oomCountOf(sliceMemoryEvents?.() ?? null);

/** Why the command of `killed`, its `ask`, under `share`, which ended killed, was stopped, read from its `scope` over `dependencies`; `oomBefore` is its slice's `oom` count from before it started, and `isTerminated` says SIGTERM ended it after a memory kill. */
async function killedWords(dependencies: CommandDependencies, share: Share, killed: Killed): Promise<string> {
  const { ask, scope, oomBefore, isTerminated } = killed;
  if (scope === null) return reviewCapOf(dependencies, killed) === null ? uncappedWords(ask.name) : uncappedInReviewWords(ask.name);
  if (!scope.isCapped) return isTerminated ? uncappedOomWords(dependencies, scope.name, ask.name) : uncappedWords(ask.name);
  const oomAfter = sliceOomCount(dependencies);
  const rise = oomBefore === null || oomAfter === null ? {} : { oomRise: oomAfter - oomBefore };
  const capped = { name: ask.name, scope: scope.name, leasedBytes: ask.elastic === true ? null : share.memoryBytes, isMemoryNamed: ask.memoryBytes !== undefined, ...(share.isLimitBooked === true && { isLimitBooked: true as const }), ...rise };
  return stoppedWords(dependencies, capped, (figures) => toldOfStop(dependencies, { pid: dependencies.pid, scope: scope.name, ...figures }));
}

/** Tell the board of `dependencies` of the `stop`, and answer what the next run will be allowed; null when it does not answer or is of an earlier release. */
async function toldOfStop(dependencies: CommandDependencies, stop: StoppedAsk): Promise<NextAllowed | null> {
  const told = await attemptAsync(() => onConnection(dependencies, (client) => client.stopped(stop)));
  return told.ok && told.value.ok ? { nextBytes: told.value.nextBytes, isMost: told.value.isMost, ...(told.value.isLimitBooked === true && { isLimitBooked: true as const }) } : null;
}

/** What a command runs with over `dependencies`: the `workers` of a wide share, else the `jobs` and `memoryBytes` of its share (with `bookedBytes`, `perJobBytes` and `allowedPerJobBytes` when it has them), the marker of the run `ask` names, no session bus when it is `inRun` and, for an elastic one, what `budget share` asks with, its `scope` and `perJobBytes` among it. */
function environmentUnder(dependencies: CommandDependencies, { jobs, workers = jobs, memoryBytes, bookedBytes = memoryBytes, perJobBytes, allowedPerJobBytes }: Share, { ask, inRun, scope }: Shared): NodeJS.ProcessEnv {
  const inherited = Object.fromEntries(Object.entries(dependencies.env).filter(([key]) => key !== SHARE_ENV && key !== RUN_NAMESPACE_ENV));
  const environment = { ...inherited, [JOBS_ENV]: String(workers), ...coresOf(ask, jobs), [MEMORY_ENV]: String(memoryBytes), [RUN_ENV]: `${dependencies.pid}:${ask.name}`, ...(inRun && { [SESSION_BUS_ENV]: NO_SESSION_BUS }), ...(dependencies.pidNamespace !== undefined && { [RUN_NAMESPACE_ENV]: dependencies.pidNamespace }) };
  if (ask.elastic !== true) return scope === null ? environment : { ...environment, [PYTHON_CPUS_ENV]: inherited[PYTHON_CPUS_ENV] ?? String(workers) };
  const most = { ...(ask.jobs !== undefined && { most: ask.jobs }), ...(ask.minJobs !== undefined && { least: ask.minJobs }) };
  const told: ShareTold = { pid: dependencies.pid, name: ask.name, at: dependencies.now(), startedJobs: jobs, perJobBytes: perJobBytes ?? bookedBytes / jobs, ...(allowedPerJobBytes !== undefined && { allowedPerJobBytes }), ...(scope !== null && { scope: scope.name }), ...(ask.command !== undefined && { command: ask.command }), ...most };
  return { ...environment, [SHARE_ENV]: JSON.stringify(told) };
}

/** The cores a wide run is told beside its workers: the `jobs` of the lease of its `ask`. PURE. */
const coresOf = (ask: Ask, jobs: number): NodeJS.ProcessEnv => (ask.wide === true ? { [CORES_ENV]: String(jobs) } : {});

/** The `systemd-run` properties that start the scope of what `ask` names held to `jobs` cores of CPU time, which for a wide one is a core a worker, so that its runner sees them all; none for an elastic one. PURE. */
const quotaArguments = (ask: Ask, jobs: number): string[] => (ask.elastic === true ? [] : ["-p", `CPUQuota=${jobs * 100}%`]);

/** The `systemd-run` properties that have the scope of the `command` yield a busy core when it is a check (HEY-501): none for one the caller `askedElastic`, which is how readings run, or one that is neither read as a check nor started wide, as the `ask` says. PURE. */
const weightArguments = ({ askedElastic, ask, command }: Shared): readonly string[] => (askedElastic !== true && isCheck(ask, command) ? YIELDING_PROPERTIES : []);

/** Whether what `ask` names is a check: started wide, or a `command` read as one. PURE. */
const isCheck = (ask: Ask, command: readonly string[]): boolean => ask.wide === true || isYielding(command);

/** `command` as `systemd-run` starts it in the scope of `name`, beside the caller's own scope, with its words kept by `verbatim`, held as `held` says and ended with herdr, as its pane's processes are. PURE. */
const scoped = ({ name, verbatim }: Scope, held: readonly string[], command: readonly string[]): string[] =>
  ["systemd-run", "--user", "--scope", "--quiet", "--slice-inherit", `--unit=${name}`, ...verbatim, "-p", `PartOf=${HERDR_UNIT.systemd}`, ...held, "--", ...command];

/** Say `why` the arguments are wrong on the stderr of `dependencies`, with the usage. */
function usage(dependencies: CommandDependencies, why: string): number {
  dependencies.err(`budget: ${why}\n${USAGE}`);
  return USAGE_EXIT;
}

/** Say `why` nothing was done on the stderr of `dependencies`. */
function refused(dependencies: CommandDependencies, why: string): number {
  dependencies.err(`budget: ${why}`);
  return REFUSED_EXIT;
}

/** Say on the stderr of `dependencies` that the `run` is inside the run `outer` names, and may not start. */
function nested(dependencies: CommandDependencies, outer: string): number {
  dependencies.err(`budget run: already inside budget run${outer}; the child must not re-launch itself`);
  return REFUSED_EXIT;
}

const VERBS: Readonly<Record<string, Verb>> = { acquire, release, run, share };
