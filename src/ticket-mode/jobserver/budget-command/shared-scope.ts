// @ts-check
/** What `budget run` asks for, sized for its command: how many cores it needs, and whether it is wide, a suite, or booked at what it was seen to use. */
import { isNamedFilesRun } from "../../../suite-slots/named-files.ts";
import { REVIEWER_UNIT } from "../../run-scope/cut-off-sandboxes.ts";
import { BYTES_PER_GB } from "../budget.ts";
import type { Asking, Shared } from "../budget-command.types.ts";
import type { Ask, BudgetRequest, CommandDependencies } from "../index.types.ts";
import { commandKeyOf } from "../leased-command/command-key.ts";
import { oneProcessCommand, pastWrappers } from "../leased-command/one-process.ts";
import { isBreakCheck, isChangedCheck, isYielding } from "../leased-command/yielding.ts";
import { runUnitOf, scopeFor } from "./command-scope.ts";
import { askOf } from "./lease-ask.ts";

/**
 * The least the changed-files check is limited at (HEY-618, HEY-659). Its peak follows the change, not the command, so a history of small runs says nothing of a broad one. Its stages run apart (HEY-633), and the test stage,
 * rstest's process and its workers together, sets this: on 2027-01-01 two checks were stopped at 4.5 GiB during their tests, holding 4.3 and 4.4 GiB before file cache. No peak in a sample of checks up to then passed 5.5 GiB.
 */
const CHANGED_CHECK_BYTES = 5.5 * BYTES_PER_GB;

/** A word of a command, or a part of a shell's, that runs break check. One that a script runs is told to the board by break check itself, once it starts. */
const RUNS_BREAK_CHECK = /(^|[\s/])break-check($|\s)/;

/** What `request` runs under `name` over `dependencies`: its ask, sized for its command, and the scope it gets. */
export async function sharedOf(dependencies: CommandDependencies, request: BudgetRequest, name: string): Promise<Shared> {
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
  const least = isChangedCheck(sized.command) ? { leastBytes: CHANGED_CHECK_BYTES } : {};
  return { ...askOf(dependencies, sized, name), ...wide, ...suite, ...least, ...keepingMark(sized), ...(key !== undefined && { command: key }) };
}

/** That the lease of `sized` keeps its cores (HEY-655): one that names none, is no suite's, and has a word of its command that runs break check. PURE. */
function keepingMark(sized: BudgetRequest): Pick<Ask, "runsBreakCheck"> {
  const isMarked = sized.suite !== true && isNamingNoCores(sized) && sized.command.some((word) => RUNS_BREAK_CHECK.test(word));
  return isMarked ? { runsBreakCheck: true } : {};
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
