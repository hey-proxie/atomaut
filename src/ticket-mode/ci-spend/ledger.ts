/**
 * The CI ledger (HEY-26): the weighted CI minutes of the settled runs the board has read, by UTC day, in `ci-days.json`, and the ISO weeks they add up to. PURE, but for the file's load, save and read.
 *
 * `Queue.ciSpend` holds each ticket's runs and drops all but the latest tickets that left the queue, so no week could be compared with the week before. This file keeps the totals themselves: one small object for each day, for good.
 *
 * A RUN COUNTS ONCE. Its id is kept in `runs` for {@link RUNS_KEPT_DAYS} days, and a run older than that is not added at all: the board may hold it for longer than the index does, and could not tell it from one already counted.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { messageOf } from "../../lib/attempt.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import { add, addByOs, RUNNER_OSES, totalsOf, type RunnerOs, type Spend } from "./weigh.ts";

const DAY_MS = 86_400_000;
export const WEEK_MS = 7 * DAY_MS;

/** How long a counted run's id is kept, in days, and so how old a run may be and still be added. */
export const RUNS_KEPT_DAYS = 35;

/** One UTC day's work: its spend, in total and by runner kind, and the commits its runs were on. A head is one push. */
export type DayCi = Spend & Readonly<{ heads: readonly string[]; byOs: Readonly<Record<RunnerOs, Spend>> }>;

/** The ledger: the day it began to be kept, the day of each run counted lately by run id, and each day's totals. */
export type CiLedger = Readonly<{ since: string; runs: Readonly<Record<string, string>>; days: Readonly<Record<string, DayCi>> }>;

/** A week's work, `from` its Monday. */
export type WeekCi = Readonly<{ from: string; weighted: number; pushes: number; jobs: number }>;

/** The last two complete weeks, each null when the ledger was not kept for the whole of it, and the week so far. */
export type CiWeeks = Readonly<{ last: WeekCi | null; before: WeekCi | null; current: WeekCi }>;

/** What `/api/ci-weeks` answers: the weeks, or why the ledger cannot be read. */
export type CiWeeksView = CiWeeks | Readonly<{ unreadable: string }>;

/** Where the board of `stateDir` keeps its ledger: beside the queue, in its tickets directory. */
export const ciDaysPath = (stateDir: string): string => join(stateDir, "tickets", "ci-days.json");

/** The UTC day of the time `at`, as `2026-11-09`. PURE. */
export const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** A ledger begun at `now`, holding nothing. PURE. */
export const emptyLedger = (now: number): CiLedger => ({ since: dayOf(now), runs: {}, days: {} });

/** A run to add, and the day it was created. */
type Counted = Readonly<{ run: BranchCiRun; day: string }>;

/**
 * The `ledger` with each settled run of `runs` it has not counted added to the day it was created, and the ids of days older than {@link RUNS_KEPT_DAYS} days before `now` dropped. Returns `ledger` itself when no run is added. PURE.
 */
export function recordSettled(ledger: CiLedger, runs: readonly BranchCiRun[], now: number): CiLedger {
  const oldest = dayOf(now - RUNS_KEPT_DAYS * DAY_MS);
  const added = uncounted(ledger, runs, oldest);
  if (added.length === 0) return ledger;
  const days = { ...ledger.days };
  for (const { run, day } of added) days[day] = withRun(days[day], run);
  return { since: ledger.since, runs: keptIds(ledger.runs, added, oldest), days };
}

/**
 * The runs of `runs` that `ledger` has not counted, each once: the settled ones created on the day `oldest` or later. A run older than that may have been counted and its id dropped since. PURE.
 */
function uncounted(ledger: CiLedger, runs: readonly BranchCiRun[], oldest: string): Counted[] {
  const found = new Map<number, Counted>();
  for (const run of runs) {
    const day = ledger.runs[run.id] === undefined ? settledDay(run) : null;
    if (day !== null && day >= oldest) found.set(run.id, { run, day });
  }
  return [...found.values()];
}

/** Whether `ledger` is done with the settled `run` at `now`: it has counted it, or never will, since the run is older than the ids it keeps or has no time it can be dated by. PURE. */
export function isDoneWith(ledger: CiLedger, run: BranchCiRun, now: number): boolean {
  const day = settledDay(run);
  if (run.status !== "completed") return false;
  return day === null || ledger.runs[run.id] !== undefined || day < dayOf(now - RUNS_KEPT_DAYS * DAY_MS);
}

/** The day `run` belongs to, or null when it has not completed or the time it was created cannot be read. PURE. */
function settledDay(run: BranchCiRun): string | null {
  const created = Date.parse(run.createdAt);
  return run.status === "completed" && Number.isFinite(created) ? dayOf(created) : null;
}

/** The ids `held` and those `added`, with their days, without the ones of a day before `oldest`. PURE. */
function keptIds(held: CiLedger["runs"], added: readonly Counted[], oldest: string): Record<string, string> {
  const ids = [...Object.entries(held), ...added.map(({ run, day }) => [String(run.id), day] as const)];
  return Object.fromEntries(ids.filter(([, day]) => day >= oldest));
}

/** The day `before` with the work of one more `run`, weighed as `weigh.ts` weighs it. PURE. */
function withRun(before: DayCi | undefined, run: BranchCiRun): DayCi {
  const { byOs, ...spend } = withoutKeys(totalsOf([run]), "pushes");
  if (before === undefined) return { ...spend, heads: [run.headSha], byOs };
  const heads = before.heads.includes(run.headSha) ? before.heads : [...before.heads, run.headSha];
  return { ...add(before, spend), heads, byOs: addByOs(before.byOs, byOs) };
}

/** The weeks of the ledger at `path` as they stand at `now`, read without holding the thread. No file yet is a ledger begun now. */
export async function readCiWeeks(path: string, now: number): Promise<CiWeeksView> {
  try {
    return weeksOf(ledgerIn(path, await readFile(path, "utf8")), now);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return weeksOf(emptyLedger(now), now);
    return { unreadable: `${path} cannot be read (${messageOf(err).split("\n")[0]})` };
  }
}

/** The weeks of `ledger` as they stand at `now`. A week that began before the ledger did is not one it recorded, and is null rather than a low total. PURE. */
export function weeksOf(ledger: CiLedger, now: number): CiWeeks {
  const current = weekStart(now);
  const complete = (start: number): WeekCi | null => (dayOf(start) >= ledger.since ? weekOf(ledger.days, start) : null);
  return { last: complete(current - WEEK_MS), before: complete(current - 2 * WEEK_MS), current: weekOf(ledger.days, current) };
}

/** The Monday 00:00Z that begins the ISO week of the time `at`. PURE. */
export function weekStart(at: number): number {
  const midnight = Math.floor(at / DAY_MS) * DAY_MS;
  return midnight - ((new Date(midnight).getUTCDay() + 6) % 7) * DAY_MS;
}

/** The work of the `days` of the week beginning at `start`, a Monday 00:00Z: a head pushed on two of them is one push. PURE. */
export function weekOf(days: CiLedger["days"], start: number): WeekCi {
  const held = Array.from({ length: 7 }, (_, index) => days[dayOf(start + index * DAY_MS)]).filter((day) => day !== undefined);
  return {
    from: dayOf(start),
    weighted: held.reduce((sum, day) => sum + day.weighted, 0),
    pushes: new Set(held.flatMap((day) => day.heads)).size,
    jobs: held.reduce((sum, day) => sum + day.jobs, 0),
  };
}

/** The ledger in the file at `path`, or null when there is no file yet. A file that cannot be read THROWS: read as empty, every run the board holds would be counted again, over the days already kept. */
export function loadLedger(path: string): CiLedger | null {
  if (!existsSync(path)) return null;
  return ledgerIn(path, readFileSync(path, "utf8"));
}

/** Replace the file at `path` with `ledger`, whole: write beside it, then rename over it. */
export function saveLedger(path: string, ledger: CiLedger): void {
  mkdirSync(dirname(path), { recursive: true });
  const next = `${path}.next`;
  writeFileSync(next, `${JSON.stringify(ledger)}\n`);
  renameSync(next, path);
}

/** The ledger the `text` of the file at `path` holds. THROWS when it is not one. PURE. */
function ledgerIn(path: string, text: string): CiLedger {
  const parsed: unknown = JSON.parse(text);
  if (!isLedger(parsed)) throw new Error(`${path} is not a CI ledger`);
  return parsed;
}

/** Whether `value` is an object that is no list and not null. PURE. */
const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether `value` is what {@link saveLedger} writes: a part that is missing or malformed is not an empty one. PURE. */
function isLedger(value: unknown): value is CiLedger {
  if (!isPlainObject(value) || !isPlainObject(value.runs) || !isPlainObject(value.days)) return false;
  return typeof value.since === "string" && Object.values(value.runs).every((day) => typeof day === "string") && Object.values(value.days).every(isDay);
}

/** Whether `value` is one day's totals as {@link saveLedger} writes them: every part a later run is added to. PURE. */
function isDay(value: unknown): boolean {
  if (!isPlainObject(value) || !Array.isArray(value.heads)) return false;
  return isSpend(value) && value.heads.every((head) => typeof head === "string") && isByOs(value.byOs);
}

/** Whether `value` holds a spend for each runner kind. PURE. */
const isByOs = (value: unknown): boolean => isPlainObject(value) && RUNNER_OSES.every((os) => isSpend(value[os]));

/** Whether `value` holds the jobs, minutes and weighted minutes of some work. PURE. */
const isSpend = (value: unknown): boolean => isPlainObject(value) && [value.jobs, value.minutes, value.weighted].every(Number.isFinite);
