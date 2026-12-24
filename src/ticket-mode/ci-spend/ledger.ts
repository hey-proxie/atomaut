/**
 * The CI ledger (HEY-26): the weighted CI minutes of the settled runs the board has read, by UTC day, in `ci-days.json`, and the ISO weeks they add up to. PURE, but for the file's load, save and read.
 *
 * `Queue.ciSpend` holds each ticket's runs and drops all but the latest tickets that left the queue, so no week could be compared with the week before. This file keeps the totals themselves: one small object for each day, for good.
 *
 * EACH ATTEMPT OF A RUN COUNTS ONCE. A run's id is kept in `runs`, and its newest counted attempt in `attempts`, for {@link RUNS_KEPT_DAYS} days, and a run older than that is not added at all: the board may hold it for longer than the index does, and
 * could not tell it from one already counted. A re-run keeps its run's id, and its record also holds the jobs of the earlier attempts, so of a later attempt only the jobs that started after the last counted one are added.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { messageOf } from "../../lib/attempt.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import { countedRun, withCompletedJobs, type CountedRun } from "./total.ts";
import { add, addByOs, RUNNER_OSES, startedAfter, totalsOf, type RunnerOs, type Spend } from "./weigh.ts";

const DAY_MS = 86_400_000;
export const WEEK_MS = 7 * DAY_MS;

/** How long a counted run's id is kept, in days, and so how old a run may be and still be added. */
export const RUNS_KEPT_DAYS = 35;

/** One UTC day's work: its spend, in total and by runner kind, and the commits its runs were on. A head is one push. */
export type DayCi = Spend & Readonly<{ heads: readonly string[]; byOs: Readonly<Record<RunnerOs, Spend>> }>;

/** The ledger: the day it began to be kept, the day of each run counted lately by run id, what was counted of each by run id (`attempts`, which a file written before it was kept does not have), and each day's totals. */
export type CiLedger = Readonly<{ since: string; runs: Readonly<Record<string, string>>; attempts?: Readonly<Record<string, CountedRun>>; days: Readonly<Record<string, DayCi>> }>;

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

/** A settled run, and the day it was created. */
type Settled = Readonly<{ run: BranchCiRun; day: string }>;

/** The parts of a ledger that runs are counted into, while the next one is being made. */
type Draft = Readonly<{ runs: Map<string, string>; attempts: Map<string, CountedRun>; days: Map<string, DayCi> }>;

/**
 * The `ledger` with each attempt of a settled run of `runs` it has not counted added to the day its run was created, and the ids of days older than {@link RUNS_KEPT_DAYS} days before `now` dropped. Returns `ledger` itself when there is none. PURE.
 */
export function recordSettled(ledger: CiLedger, runs: readonly BranchCiRun[], now: number): CiLedger {
  const oldest = dayOf(now - RUNS_KEPT_DAYS * DAY_MS);
  const draft: Draft = { runs: new Map(Object.entries(ledger.runs)), attempts: new Map(Object.entries(ledger.attempts ?? {})), days: new Map(Object.entries(ledger.days)) };
  let isChanged = false;
  for (const settled of settledSince(runs, oldest)) isChanged = countInto(draft, settled) || isChanged;
  return isChanged ? { since: ledger.since, ...keptIds(draft, oldest), days: Object.fromEntries(draft.days) } : ledger;
}

/** The settled runs of `runs` created on the day `oldest` or later. A run older than that may have been counted and its id dropped since. PURE. */
function settledSince(runs: readonly BranchCiRun[], oldest: string): Settled[] {
  return runs.flatMap((run) => {
    const day = settledDay(run);
    return day !== null && day >= oldest ? [{ run, day }] : [];
  });
}

/** Count into `draft` what the `settled` run holds that it has not, and say whether `draft` changed. A run counted with no attempt recorded is recorded as it is now seen and adds nothing: which attempts its day holds is not known. */
function countInto(draft: Draft, settled: Settled): boolean {
  const run = withCompletedJobs(settled.run);
  const id = String(run.id);
  const before = draft.attempts.get(id);
  if (hasCounted(before, run)) return false;
  const isUnrecorded = before === undefined && draft.runs.has(id);
  draft.attempts.set(id, countedRun(run, before));
  if (!isUnrecorded) addToDay(draft, { ...settled, run }, before);
  return true;
}

/** Add to `draft` the `settled` run: its id, and to its day the jobs that started after the last one counted `before`, or all of them for a run not counted yet. */
function addToDay(draft: Draft, settled: Settled, before: CountedRun | undefined): void {
  const { run, day } = settled;
  const [fresh] = before === undefined ? [run] : startedAfter([run], before.through);
  draft.runs.set(String(run.id), day);
  draft.days.set(day, withRun(draft.days.get(day), fresh!));
}

/** Whether `counted`, what a ledger holds of `run`, is of its attempt or a later one. A run that reports no attempt is its first. PURE. */
const hasCounted = (counted: CountedRun | undefined, run: BranchCiRun): boolean => (counted?.attempt ?? 0) >= (run.attempt ?? 1);

/** Whether `ledger` is done with the settled `run` at `now`: it has counted its attempt, or never will, since the run is older than the ids it keeps or has no time it can be dated by. PURE. */
export function isDoneWith(ledger: CiLedger, run: BranchCiRun, now: number): boolean {
  const day = settledDay(run);
  if (run.status !== "completed") return false;
  return day === null || hasCounted(ledger.attempts?.[run.id], run) || day < dayOf(now - RUNS_KEPT_DAYS * DAY_MS);
}

/** The day `run` belongs to, or null when it has not completed or the time it was created cannot be read. PURE. */
function settledDay(run: BranchCiRun): string | null {
  const created = Date.parse(run.createdAt);
  return run.status === "completed" && Number.isFinite(created) ? dayOf(created) : null;
}

/** The ids of `draft`, with their days and what was counted of them, without the ones of a day before `oldest`. PURE. */
function keptIds(draft: Draft, oldest: string): Pick<Required<CiLedger>, "runs" | "attempts"> {
  const { runs, attempts } = draft;
  const kept = [...runs].filter(([, day]) => day >= oldest);
  const ids = new Set(kept.map(([id]) => id));
  return { runs: Object.fromEntries(kept), attempts: Object.fromEntries([...attempts].filter(([id]) => ids.has(id))) };
}

/** The day `before` with the work of the jobs of one more `run`, weighed as `weigh.ts` weighs it. PURE. */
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

/** Whether `value` holds the parts of a ledger, each of them an object, with `attempts` as {@link areAttempts} reads it. PURE. */
const hasLedgerParts = (value: unknown): value is Record<string, unknown> & Readonly<{ runs: Record<string, unknown>; days: Record<string, unknown> }> =>
  isPlainObject(value) && isPlainObject(value.runs) && isPlainObject(value.days) && areAttempts(value.attempts);

/** Whether `value` is what {@link saveLedger} writes: a part that is missing or malformed is not an empty one. PURE. */
function isLedger(value: unknown): value is CiLedger {
  if (!hasLedgerParts(value)) return false;
  return typeof value.since === "string" && Object.values(value.runs).every((day) => typeof day === "string") && Object.values(value.days).every(isDay);
}

/** Whether `value` is what a ledger's `attempts` holds, or is missing, as in a file written before it was kept. PURE. */
const areAttempts = (value: unknown): boolean => value === undefined || (isPlainObject(value) && Object.values(value).every(isCountedRun));

/** Whether `value` is what was counted of one run. PURE. */
const isCountedRun = (value: unknown): boolean => isPlainObject(value) && [value.attempt, value.through].every(Number.isFinite);

/** Whether `value` is one day's totals as {@link saveLedger} writes them: every part a later run is added to. PURE. */
function isDay(value: unknown): boolean {
  if (!isPlainObject(value) || !Array.isArray(value.heads)) return false;
  return isSpend(value) && value.heads.every((head) => typeof head === "string") && isByOs(value.byOs);
}

/** Whether `value` holds a spend for each runner kind. PURE. */
const isByOs = (value: unknown): boolean => isPlainObject(value) && RUNNER_OSES.every((os) => isSpend(value[os]));

/** Whether `value` holds the jobs, minutes and weighted minutes of some work. PURE. */
const isSpend = (value: unknown): boolean => isPlainObject(value) && [value.jobs, value.minutes, value.weighted].every(Number.isFinite);
