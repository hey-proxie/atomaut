// @ts-check
/** What `atomaut budget` was asked (HEY-143). PURE. */

import type { Amounts } from "./budget-arguments.types.ts";
import type { BudgetRequest } from "./index.types.ts";

const UNIT_BYTES: Readonly<Record<string, number>> = { K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 };

/** What a command run under a share is told of it. */
export const JOBS_ENV = "ATOMAUT_BUDGET_JOBS";
/** The cores a wide run held as it started, beside `$ATOMAUT_BUDGET_JOBS`, which for one is its workers: what a command that shares those cores out reads (HEY-528). */
export const CORES_ENV = "ATOMAUT_BUDGET_CORES";
/** The fewest workers a wide run starts, though it holds one core as it starts: its pool is fixed for the whole run, and the cores it is given later need workers (HEY-552). */
export const WIDE_LEAST_WORKERS = 4;
/** The memory of the share a command run under one has. */
export const MEMORY_ENV = "ATOMAUT_BUDGET_MEMORY";
/** The marker a command run under `budget run` carries: the pid of that `budget run`, a `:`, and its `--name`. */
export const RUN_ENV = "ATOMAUT_BUDGET_RUN";
/** The pid namespace the pid of {@link RUN_ENV} is in, for a command that has one of its own (HEY-610). */
export const RUN_NAMESPACE_ENV = "ATOMAUT_BUDGET_PID_NAMESPACE";
/** What `budget share` reads of the elastic lease its command runs under (HEY-291): JSON that only it reads. */
export const SHARE_ENV = "ATOMAUT_BUDGET_SHARE";

/** The arguments before a `--`, which are `budget`'s own, of `argv`. PURE. */
export const ownArguments = (argv: readonly string[]): readonly string[] => (argv.includes("--") ? argv.slice(0, argv.indexOf("--")) : argv);

/** The arguments `argv` as a request, or why they are none. PURE. */
export function requestOf(argv: readonly string[]): BudgetRequest | string {
  const commandArguments = ownArguments(argv);
  const amounts = amountsOf(commandArguments);
  if (typeof amounts === "string") return amounts;
  const wrong = wrongLeast(commandArguments, amounts);
  if (wrong !== null) return wrong;
  const words = commandArguments.filter((each) => !each.startsWith("--"));
  return { ...amounts, name: flag(commandArguments, "name"), wait: commandArguments.includes("--wait"), single: commandArguments.includes("--single"), elastic: commandArguments.includes("--elastic"), ...(commandArguments.includes("--wide") && { wide: true }), ...(commandArguments.includes("--suite") && { wide: true, suite: true }), ...(commandArguments.includes("--own-jobs") && { ownJobs: true }), json: commandArguments.includes("--json"), words, command: argv.slice(commandArguments.length + 1) };
}

/** Why the `--min-jobs` of `commandArguments`, read as `minJobs` beside `jobs`, cannot stand with the rest, or null. PURE. */
function wrongLeast(commandArguments: readonly string[], { jobs, minJobs }: Amounts): string | null {
  if (minJobs === undefined) return null;
  if (jobs === undefined) return "--min-jobs needs --jobs";
  if (minJobs > jobs) return "--min-jobs must not be above --jobs";
  return commandArguments.includes("--single") ? "--min-jobs and --single do not go together" : null;
}

/** The jobs and memory `commandArguments` name, or why one of them is wrong. PURE. */
function amountsOf(commandArguments: readonly string[]): Amounts | string {
  const jobs = flag(commandArguments, "jobs");
  if (jobs !== undefined && !/^[1-9]\d*$/.test(jobs)) return "--jobs must be a whole number of at least 1";
  const least = flag(commandArguments, "min-jobs");
  if (least !== undefined && !/^[1-9]\d*$/.test(least)) return "--min-jobs must be a whole number of at least 1";
  const memory = flag(commandArguments, "memory");
  const memoryBytes = memory === undefined ? undefined : parseSize(memory);
  if (memoryBytes === null) return "--memory must be a size, such as 2G or 512M";
  const running = flag(commandArguments, "running");
  if (running !== undefined && !/^\d+$/.test(running)) return "--running must be a whole number";
  return { ...(jobs !== undefined && { jobs: Number(jobs) }), ...(least !== undefined && { minJobs: Number(least) }), ...(memoryBytes !== undefined && { memoryBytes }), ...(running !== undefined && { running: Number(running) }) };
}

/** `text` as bytes: `2G`, `512M`, `1.5GB` or a whole number of bytes. Null when it is none. PURE. */
export function parseSize(text: string): number | null {
  const found = /^(\d+(?:\.\d+)?)\s*(?:([KMGT])(?:i?B)?)?$/i.exec(text.trim());
  if (found === null) return null;
  return Math.round(Number(found[1]) * (found[2] === undefined ? 1 : UNIT_BYTES[found[2].toUpperCase()]));
}

/** The value of the flag `--name=` among `commandArguments`, for the `name` given, or undefined. PURE. */
const flag = (commandArguments: readonly string[], name: string): string | undefined => commandArguments.find((each) => each.startsWith(`--${name}=`))?.slice(`--${name}=`.length);
