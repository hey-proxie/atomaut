// @ts-check
/** What `atomaut budget` was asked (HEY-143). PURE. */

const UNIT_BYTES: Readonly<Record<string, number>> = { K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 };

/** What a command run under a share is told of it. */
export const JOBS_ENV = "ATOMAUT_BUDGET_JOBS";
/** The memory of the share a command run under one has. */
export const MEMORY_ENV = "ATOMAUT_BUDGET_MEMORY";
/** The marker a command run under `budget run` carries: the pid of that `budget run`, a `:`, and its `--name`. */
export const RUN_ENV = "ATOMAUT_BUDGET_RUN";
/** What `budget share` reads of the elastic lease its command runs under (HEY-291): JSON that only it reads. */
export const SHARE_ENV = "ATOMAUT_BUDGET_SHARE";

/** What the arguments asked: the flags, the words that are none, and the command after `--`. */
export type BudgetRequest = Readonly<{ name?: string; jobs?: number; minJobs?: number; memoryBytes?: number; running?: number; wait: boolean; single: boolean; elastic: boolean; json: boolean; words: readonly string[]; command: readonly string[] }>;

/** The arguments before a `--`, which are `budget`'s own, of `argv`. PURE. */
export const ownArguments = (argv: readonly string[]): readonly string[] => (argv.includes("--") ? argv.slice(0, argv.indexOf("--")) : argv);

/** The arguments `argv` as a request, or why they are none. PURE. */
export function requestOf(argv: readonly string[]): BudgetRequest | string {
  const args = ownArguments(argv);
  const amounts = amountsOf(args);
  if (typeof amounts === "string") return amounts;
  const wrong = wrongLeast(args, amounts);
  if (wrong !== null) return wrong;
  const words = args.filter((each) => !each.startsWith("--"));
  return { ...amounts, name: flag(args, "name"), wait: args.includes("--wait"), single: args.includes("--single"), elastic: args.includes("--elastic"), json: args.includes("--json"), words, command: argv.slice(args.length + 1) };
}

/** The amounts an argument list names. */
type Amounts = Readonly<{ jobs?: number; minJobs?: number; memoryBytes?: number; running?: number }>;

/** Why the `--min-jobs` of `args`, read as `minJobs` beside `jobs`, cannot stand with the rest, or null. PURE. */
function wrongLeast(args: readonly string[], { jobs, minJobs }: Amounts): string | null {
  if (minJobs === undefined) return null;
  if (jobs === undefined) return "--min-jobs needs --jobs";
  if (minJobs > jobs) return "--min-jobs must not be above --jobs";
  const other = ["--single", "--elastic"].find((each) => args.includes(each));
  return other === undefined ? null : `--min-jobs and ${other} do not go together`;
}

/** The jobs and memory `args` name, or why one of them is wrong. PURE. */
function amountsOf(args: readonly string[]): Amounts | string {
  const jobs = flag(args, "jobs");
  if (jobs !== undefined && !/^[1-9]\d*$/.test(jobs)) return "--jobs must be a whole number of at least 1";
  const least = flag(args, "min-jobs");
  if (least !== undefined && !/^[1-9]\d*$/.test(least)) return "--min-jobs must be a whole number of at least 1";
  const memory = flag(args, "memory");
  const memoryBytes = memory === undefined ? undefined : parseSize(memory);
  if (memoryBytes === null) return "--memory must be a size, such as 2G or 512M";
  const running = flag(args, "running");
  if (running !== undefined && !/^\d+$/.test(running)) return "--running must be a whole number";
  return { ...(jobs === undefined ? {} : { jobs: Number(jobs) }), ...(least === undefined ? {} : { minJobs: Number(least) }), ...(memoryBytes === undefined ? {} : { memoryBytes }), ...(running === undefined ? {} : { running: Number(running) }) };
}

/** `text` as bytes: `2G`, `512M`, `1.5GB` or a whole number of bytes. Null when it is none. PURE. */
export function parseSize(text: string): number | null {
  const found = /^(\d+(?:\.\d+)?)\s*(?:([KMGT])(?:i?B)?)?$/i.exec(text.trim());
  if (found === null) return null;
  return Math.round(Number(found[1]) * (found[2] === undefined ? 1 : UNIT_BYTES[found[2].toUpperCase()]!));
}

/** The value of the flag `--name=` among `args`, for the `name` given, or undefined. PURE. */
const flag = (args: readonly string[], name: string): string | undefined => args.find((each) => each.startsWith(`--${name}=`))?.slice(`--${name}=`.length);
