/**
 * The command words, flags and argument readers of `trace`: each command reads its own arguments, and an unknown one is refused with the usage of that command.
 */
import { COST_BY } from "./store.ts";
import type { CostBy } from "./store.types.ts";
import { defaultStore } from "./otel-receiver-program.ts";
import { weekStart } from "./aggregate.ts";
import { DEFAULT_GITHUB_CALLS } from "./github-reads/github-budget.ts";
import { MS_PER_DAY, WEEK_DAYS } from "./trace-time.ts";

const DEFAULT_SINCE_DAYS = 3;

const AGGREGATE_FLAG = "--aggregate";
const MAP_FLAG = "--map";
export const HTML_FLAG = "--html";
const USAGE = "usage: trace -- <row-or-pr number> [--since <ISO>] [--store <path>] [--json 1] [--html --out <path>]";
const WAKE_CACHE_FLAG = "--wake-cache";
const WAKE_OUTCOMES_FLAG = "--wake-outcomes";
const INGEST_FLAG = "--ingest";
const FRESHNESS_FLAG = "--freshness";
const COMPACT_STORE_WORD = "compact-store";
const DUPLICATES_WORD = "duplicates";
const COST_WORD = "cost";
export const MAX_DUPLICATES_SHOWN = 20;
const DRY_RUN_FLAG = "--dry-run";
/**
 * A week of wakes: enough that each standing seat has a hundred or more first turns, and the store holds little older.
 */
const DEFAULT_WAKE_CACHE_DAYS = 7;
/**
 * 4 January is always in ISO week 1.
 */
const ISO_WEEK_ONE_DAY = 4;
const MAX_ISO_WEEK = 53;

const DEFAULT_AGGREGATE_WEEKS = 4;

export const isAggregate = (argv: string[]) => argv.includes(AGGREGATE_FLAG);

export const isMap = (argv: string[]) => argv.includes(MAP_FLAG);

export const isWakeCache = (argv: string[]) => argv.includes(WAKE_CACHE_FLAG);

export const isWakeOutcomes = (argv: string[]) => argv.includes(WAKE_OUTCOMES_FLAG);

export const isIngest = (argv: string[]) => argv.includes(INGEST_FLAG);

export const isFreshness = (argv: string[]) => argv.includes(FRESHNESS_FLAG);

export const isCompactStore = (argv: string[]) => argv.includes(COMPACT_STORE_WORD);

/**
 * The command word of `trace <word> ...`: the first argument that is not the `--` separator. A word is only a command in that place, so `--cause cost` is not one.
 * @param argv the arguments the command was run with
 */
const commandWord = (argv: string[]) => argv.find((word) => word !== "--");

export const isDuplicates = (argv: string[]) => commandWord(argv) === DUPLICATES_WORD;

export const isCost = (argv: string[]) => commandWord(argv) === COST_WORD;

const COST_USAGE = `trace cost --by ${COST_BY.join("|")} [--since <ISO>] [--store <path>]`;

/**
 * `--html` takes no value, so it is taken out before the rest are read as flag/value pairs.
 * @param argv the arguments of the command
 */
export function parseArguments(argv: string[]) {
  const [first, ...given] = argv[0] === "--" ? argv.slice(1) : argv;
  const number = Number(first);
  if (!Number.isSafeInteger(number) || number <= 0) throw new Error(USAGE);
  const rest = given.filter((word) => word !== HTML_FLAG);
  const flags = flagsOf(rest);
  const since = flags.since ? Date.parse(flags.since) : Date.now() - DEFAULT_SINCE_DAYS * MS_PER_DAY;
  // eslint-disable-next-line unicorn/prefer-type-error -- the CLI prints the error's class name, so an invalid flag value stays a plain Error as its message has always been shown
  if (Number.isNaN(since)) throw new Error(`--since must be an ISO time (got ${flags.since})`);
  const html = given.includes(HTML_FLAG);
  if (html && !flags.out) throw new Error(`--html needs --out <path>: the page is written to a file, never to the terminal. ${USAGE}`);
  return { number, since, store: flags.store ?? defaultStore(), json: flags.json === "1", html, out: flags.out };
}

/** The `--flag value` pairs of `rest`, keyed by the flag's name without its dashes. */
function flagsOf(rest: string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let index = 0; index < rest.length; index += 2) flags[rest[index].replace(/^--/, "")] = rest[index + 1];
  return flags;
}

/**
 * `trace duplicates [--store <path>]`: any other argument is refused, as `compact-store`'s are.
 * @param argv the arguments of the command
 */
export function parseDuplicatesArguments(argv: string[]) {
  const [, ...given] = argv.filter((word) => word !== "--");
  const [flag, value, ...extra] = given;
  const isUnknownArgument = given.length > 0 && (flag !== "--store" || !value || extra.length > 0);
  if (isUnknownArgument) throw new Error(`unknown argument ${given.join(" ")}: trace duplicates [--store <path>]`);
  return { store: value ?? defaultStore() };
}

/**
 * `trace cost --by day|row|cause|session [--since <ISO>] [--store <path>]`: `--by` is required, because a sum with no stated grouping is the hand-rolled one.
 * @param argv the arguments of the command
 */
export function parseCostArguments(argv: string[]) {
  const [, ...given] = argv.filter((word) => word !== "--");
  const flags: Record<string, string> = {};
  for (let index = 0; index < given.length; index += 2) Object.assign(flags, costFlagAt(given, index));
  if (!COST_BY.includes(flags.by as CostBy)) throw new Error(`--by must be one of ${COST_BY.join(", ")} (got ${flags.by ?? "nothing"}): ${COST_USAGE}`);
  const since = flags.since === undefined ? null : Date.parse(flags.since);
  if (since !== null && Number.isNaN(since)) throw new Error(`--since must be an ISO time (got ${flags.since})`);
  return { by: flags.by as CostBy, since, store: flags.store ?? defaultStore() };
}

function costFlagAt(given: string[], index: number) {
  const name = given[index];
  if (!["--by", "--since", "--store"].includes(name) || given[index + 1] === undefined) throw new Error(`unknown argument ${given.slice(index).join(" ")}: ${COST_USAGE}`);
  return { [name.slice(2)]: given[index + 1] };
}

/**
 * `trace compact-store [--store <path>] [--dry-run]`: any other argument is refused, because a misspelt `--dry-run` would rewrite the store.
 * @param argv the arguments of the command
 */
export function parseCompactStoreArguments(argv: string[]) {
  const rest = (argv[0] === "--" ? argv.slice(1) : argv).filter((word) => word !== COMPACT_STORE_WORD);
  const dryRun = rest.includes(DRY_RUN_FLAG);
  const given = rest.filter((word) => word !== DRY_RUN_FLAG);
  const [flag, value, ...extra] = given;
  const isUnknownArgument = given.length > 0 && (flag !== "--store" || !value || extra.length > 0);
  if (isUnknownArgument) throw new Error(`unknown argument ${given.join(" ")}: trace compact-store [--store <path>] [--dry-run]`);
  return { store: value ?? defaultStore(), dryRun };
}

/**
 * `trace -- --aggregate [--since <ISO>] [--calls <n>] [--store <path>] [--json 1]`: the weekly token-efficiency report. `--since` is rounded down to its Monday 00:00 UTC, so the first week is a
 * whole one; without it the report starts four weeks before the current one.
 * @param argv the arguments of the command
 */
export function parseAggregateArguments(argv: string[]) {
  const rest = (argv[0] === "--" ? argv.slice(1) : argv).filter((word) => word !== AGGREGATE_FLAG);
  const flags = flagsOf(rest);
  const requested = flags.since ? Date.parse(flags.since) : weekStart(Date.now()) - DEFAULT_AGGREGATE_WEEKS * WEEK_DAYS * MS_PER_DAY;
  // eslint-disable-next-line unicorn/prefer-type-error -- the CLI prints the error's class name, so an invalid flag value stays a plain Error as its message has always been shown
  if (Number.isNaN(requested)) throw new Error(`--since must be an ISO time (got ${flags.since})`);
  const budget = flags.calls === undefined ? DEFAULT_GITHUB_CALLS : Number(flags.calls);
  if (!Number.isSafeInteger(budget) || budget < 0) throw new Error(`--calls must be a whole number of gh api calls (got ${flags.calls})`);
  return { since: weekStart(requested), store: flags.store ?? defaultStore(), json: flags.json === "1", budget };
}

/**
 * `trace -- --map --out <path> [--repo <r>] [--week <n>] [--cause <c>] [--since <ISO>] [--calls <n>] [--store <path>]`: the across-rows process map, written to one HTML file. `--since` is the start of
 * the merge window and is NOT rounded to a Monday (a map of the last 7 days is a map of the last 7 days); without it the window starts where `--aggregate`'s does, or at `--week`'s Monday when that is given.
 * @param argv the arguments of the command
 * @param now the time the default window is counted back from
 */
export function parseMapArguments(argv: string[], now: number = Date.now()) {
  const rest = (argv[0] === "--" ? argv.slice(1) : argv).filter((word) => word !== MAP_FLAG);
  const flags = flagsOf(rest);
  if (!flags.out) throw new Error("usage: trace -- --map --out <path> [--repo <r>] [--week <n>] [--cause <c>] [--since <ISO>] [--calls <n>] [--store <path>]");
  const week = flags.week === undefined ? undefined : parseWeek(flags.week, now);
  const requested = flags.since ? Date.parse(flags.since) : (week ?? weekStart(now) - DEFAULT_AGGREGATE_WEEKS * WEEK_DAYS * MS_PER_DAY);
  // eslint-disable-next-line unicorn/prefer-type-error -- the CLI prints the error's class name, so an invalid flag value stays a plain Error as its message has always been shown
  if (Number.isNaN(requested)) throw new Error(`--since must be an ISO time (got ${flags.since})`);
  const budget = flags.calls === undefined ? DEFAULT_GITHUB_CALLS : Number(flags.calls);
  if (!Number.isSafeInteger(budget) || budget < 0) throw new Error(`--calls must be a whole number of gh api calls (got ${flags.calls})`);
  return { since: requested, store: flags.store ?? defaultStore(), out: flags.out, budget, filter: { repo: flags.repo, week, cause: flags.cause } };
}

/**
 * `--week` names one Monday-first UTC week: `2026-W40`, any day or time in it (`2026-09-30`), or a bare ISO week number `40` of this year. Returns its Monday 00:00 UTC.
 * @param text the week as typed
 * @param now the time a bare week number is counted in
 */
export function parseWeek(text: string, now: number) {
  const iso = /^(?:(\d{4})-W)?(\d{1,2})$/i.exec(text);
  if (iso) return mondayOfNumberedWeek(iso, text, now);
  const day = Date.parse(text);
  // eslint-disable-next-line unicorn/prefer-type-error -- the CLI prints the error's class name, so an invalid flag value stays a plain Error as its message has always been shown
  if (Number.isNaN(day)) throw new Error(`--week must be an ISO week (2026-W40 or 40) or a date in the week (got ${text})`);
  return weekStart(day);
}

function mondayOfNumberedWeek(iso: RegExpExecArray, text: string, now: number) {
  const week = Number(iso[2]);
  if (week < 1 || week > MAX_ISO_WEEK) throw new Error(`--week ${text} is not an ISO week (1 to ${MAX_ISO_WEEK})`);
  const year = iso[1] ? Number(iso[1]) : new Date(now).getUTCFullYear();
  return weekStart(Date.UTC(year, 0, ISO_WEEK_ONE_DAY)) + (week - 1) * WEEK_DAYS * MS_PER_DAY;
}

/**
 * `trace -- --ingest [--since <ISO>] [--store <path>]` and `trace -- --freshness [--store <path>]` (agent-org#498). `--since` is the window of transcripts looked at, as in the other
 * modes (the last three days); a transcript the state has already read costs a `stat`, so it is not what the run costs.
 * @param argv the arguments of the command
 * @param now the time the default window is counted back from
 */
export function parseIngestArguments(argv: string[], now: number = Date.now()) {
  const rest = (argv[0] === "--" ? argv.slice(1) : argv).filter((word) => word !== INGEST_FLAG && word !== FRESHNESS_FLAG);
  const flags = flagsOf(rest);
  const since = flags.since ? Date.parse(flags.since) : now - DEFAULT_SINCE_DAYS * MS_PER_DAY;
  // eslint-disable-next-line unicorn/prefer-type-error -- the CLI prints the error's class name, so an invalid flag value stays a plain Error as its message has always been shown
  if (Number.isNaN(since)) throw new Error(`--since must be an ISO time (got ${flags.since})`);
  return { since, store: flags.store ?? defaultStore() };
}

/**
 * `trace -- --wake-outcomes [--since <ISO>] [--until <ISO>] [--store <path>] [--json 1]`: what the wakes of a window did, per cause (agent-org#487). `--since` is NOT rounded to a Monday; without it the
 * window is the last seven days, and `--until` (default: now) ends it.
 * @param argv the arguments of the command
 * @param now the time the default window is counted back from
 */
export function parseWakeOutcomesArguments(argv: string[], now: number = Date.now()) {
  const { since, until, store, json } = parseWakeCacheArguments(argv.filter((word) => word !== WAKE_OUTCOMES_FLAG), now);
  return { since, until, store, json };
}

/**
 * `trace -- --wake-cache [--since <ISO>] [--until <ISO>] [--store <path>] [--json 1]`: the cache write of the first turn after each wake, per seat (#3563). `--since` is the start of the window and
 * is NOT rounded to a Monday; without it the window is the last seven days. `--until` ends it (default: now), so a before and an after of a change are two runs of one instrument.
 * @param argv the arguments of the command
 * @param now the time the default window is counted back from
 */
export function parseWakeCacheArguments(argv: string[], now: number = Date.now()) {
  const rest = (argv[0] === "--" ? argv.slice(1) : argv).filter((word) => word !== WAKE_CACHE_FLAG);
  const flags = flagsOf(rest);
  const since = flags.since ? Date.parse(flags.since) : now - DEFAULT_WAKE_CACHE_DAYS * MS_PER_DAY;
  // eslint-disable-next-line unicorn/prefer-type-error -- the CLI prints the error's class name, so an invalid flag value stays a plain Error as its message has always been shown
  if (Number.isNaN(since)) throw new Error(`--since must be an ISO time (got ${flags.since})`);
  const until = flags.until ? Date.parse(flags.until) : now;
  // eslint-disable-next-line unicorn/prefer-type-error -- the CLI prints the error's class name, so an invalid flag value stays a plain Error as its message has always been shown
  if (Number.isNaN(until)) throw new Error(`--until must be an ISO time (got ${flags.until})`);
  return { since, until, store: flags.store ?? defaultStore(), json: flags.json === "1" };
}
