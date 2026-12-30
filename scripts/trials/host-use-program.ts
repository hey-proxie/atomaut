// @ts-check
/**
 * What this host's leases and live runs hold beside what it uses (HEY-446), a line for each sample and then the table. It only reads: the leases and the runs' cores from the jobserver's socket, since the board's HTTP routes answer only to
 * the person's key, and the use from the runs' cgroups and `/proc/stat`. An early end (Ctrl-C, or SIGTERM) still prints the table of the samples taken.
 */
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

import { attemptAsync } from "../../src/lib/attempt.ts";
import { scopeWatch } from "../../src/ticket-mode/host-pressure/resource-use/scope-use.ts";
import { liveSampleSeams, takeSample } from "../../src/ticket-mode/host-pressure/sample.ts";
import type { Sample, ScopeSample } from "../../src/ticket-mode/host-pressure/sample.types.ts";
import { BYTES_PER_GB, gigabytes, reserveOf } from "../../src/ticket-mode/jobserver/budget.ts";
import { onConnection } from "../../src/ticket-mode/jobserver/share/budget-share.ts";
import { liveShareSeams } from "../../src/ticket-mode/jobserver/share/share-seams.ts";
import { hostSettingsOf } from "../../src/ticket-mode/worktree-command.ts";
import type { CpuTimes, Figure, HostUseSeams, Reading, Row, Settings, Watch } from "./host-use.types.ts";

const USAGE = "usage: node scripts/trials/host-use.ts [--minutes=<n>] [--every=<seconds, at most 30>]";
const MINUTES = 30;
const EVERY_S = 25;
/** A scope's use is taken over the last 30 seconds (`scope-use.ts`), so samples further apart would give none. */
const MOST_EVERY_S = 30;
const HALF_A_CORE = 0.5;
const USAGE_EXIT = 2;

/** Read the host as the flags of `argv` say, through `seams`, and print it; answers the exit code. */
export async function entry(argv: readonly string[], seams: HostUseSeams = liveSeams()): Promise<number> {
  const settings = settingsOf(argv);
  if (settings === null) {
    seams.out(USAGE);
    return USAGE_EXIT;
  }
  const readings = await readingsOf(settings, seams);
  for (const text of table(readings, settings)) seams.out(text);
  return 0;
}

/** The minutes and seconds between samples `argv` names, or null when it names anything else. PURE. */
function settingsOf(argv: readonly string[]): Settings | null {
  const named = new Map(argv.map((each) => /^--(minutes|every)=(\d+(?:\.\d+)?)$/.exec(each)).map((found) => [found?.[1], Number(found?.[2])]));
  if (named.has(undefined)) return null;
  const settings = { minutes: named.get("minutes") ?? MINUTES, everyS: named.get("every") ?? EVERY_S };
  return settings.minutes > 0 && settings.everyS > 0 && settings.everyS <= MOST_EVERY_S ? settings : null;
}

/** A sample of the host every `everyS` seconds for `minutes`, each said through `seams` as it is taken, until they say to stop. */
async function readingsOf({ minutes, everyS }: Settings, seams: HostUseSeams): Promise<Reading[]> {
  const watch = await startedWatch(seams);
  const readings: Reading[] = [];
  for (let left = Math.max(1, Math.round((minutes * 60) / everyS)); left > 0 && !seams.stopped.aborted; left--) {
    await seams.pause(everyS * 1000);
    if (!seams.stopped.aborted) await addReading(readings, watch, seams);
  }
  return readings;
}

/** Take one sample of `watch`, keep it among the `readings` and say it through `seams`. */
async function addReading(readings: Reading[], watch: Watch, seams: HostUseSeams): Promise<void> {
  const reading = await readingOf(watch, seams);
  readings.push(reading);
  seams.out(line(reading));
}

/** A watch over the host of `seams` that has looked once, so that the counts have started. */
async function startedWatch(seams: HostUseSeams): Promise<Watch> {
  const scopes = scopeWatch();
  const sample = async (): Promise<Sample> => {
    const taken = await seams.sample();
    return "unavailable" in taken ? taken : scopes(taken);
  };
  await sample();
  return { sample, busyCores: busyCounter(seams) };
}

/** The cores busy since it was last asked, by the counts of `seams`, from now on. */
function busyCounter(seams: HostUseSeams): Watch["busyCores"] {
  let before = seams.cpu();
  return () => {
    const [from, now] = [before, seams.cpu()];
    before = now;
    return busyBetween(from, now);
  };
}

/** How many cores were busy between the counts `from` and `now`. PURE. */
function busyBetween(from: CpuTimes, now: CpuTimes): number {
  const total = now.total - from.total;
  return total > 0 ? ((now.busy - from.busy) / total) * now.cores : 0;
}

/** What one sample of `watch` shows, with what the board of `seams` holds. */
async function readingOf(watch: Watch, seams: HostUseSeams): Promise<Reading> {
  const sample = await watch.sample();
  const asked = await attemptAsync(() => seams.budget());
  const seen = { at: sample.at, busyCores: watch.busyCores(), ...shownBy(sample) };
  if (!asked.ok) return seen;
  const { waiting = [], held } = asked.value;
  return { ...seen, waiting: waiting.length, ...(held !== undefined && { held }) };
}

/** The cores each run's own scopes of `sample` used, and those its host keeps for short work. PURE. */
function shownBy(sample: Sample): Pick<Reading, "own" | "reserve"> {
  return "unavailable" in sample ? { own: [], reserve: 0 } : { own: ownCores(sample.scopes), reserve: reserveOf(sample).tokens };
}

/** The cores each run's own scopes of `scopes` used, its heavy commands' left out. PURE. */
function ownCores(scopes: readonly ScopeSample[]): number[] {
  const units = new Map<string, number>();
  for (const { unit, scope, cores } of scopes) {
    if (cores !== undefined && !scope.startsWith(`${unit}-cmd-`)) units.set(unit, (units.get(unit) ?? 0) + cores);
  }
  return units.values().toArray();
}

/** One sample, on a line: when it was taken (`at`), the `busyCores`, how many asks were `waiting` and what was `held`. PURE. */
function line({ at, busyCores, waiting, held }: Reading): string {
  const board = waiting === undefined ? "the board did not answer" : `${waiting} waiting`;
  const figures = held === undefined ? "" : `, ${held.jobs} cores leased, ${gigabytes(held.memoryBytes)} leased, ${held.runs} runs hold ${held.runCores}`;
  return `${new Date(at).toISOString()} busy ${busyCores.toFixed(1)}, ${board}${figures}`;
}

/** The table of the `readings` taken every `everyS` seconds. PURE. */
export function table(readings: readonly Reading[], { everyS }: Settings): string[] {
  if (readings.length === 0) return ["no sample was taken"];
  const rows = [["samples", `${readings.length}, ${everyS} s apart`], ...useRows(readings), ...scopeRows(readings), ...reachRows(readings)];
  const answered = readings.filter((each) => each.waiting !== undefined);
  const isOlder = answered.length > 0 && answered.every((each) => each.held === undefined);
  const note = isOlder ? ["the board is older than this script and does not say what is held"] : [];
  return [...note, "| figure | value |", "| -- | -- |", ...rows.map(([name, value]) => `| ${name} | ${value} |`)];
}

/** How often something waited, what was busy and what was held, over `readings`. PURE. */
function useRows(readings: readonly Reading[]): Row[] {
  const counts = readings.flatMap((each) => each.waiting ?? []);
  const waited = counts.length === 0 ? "unknown" : `${counts.filter((waiting) => waiting > 0).length} of ${counts.length} samples`;
  return [
    ["something waited in", waited],
    ["busy cores", meanOf(readings, (each) => each.busyCores)],
    ["leased cores", meanOf(readings, (each) => each.held?.jobs)],
    ["runs live", meanOf(readings, (each) => each.held?.runs)],
    ["cores the runs hold", meanOf(readings, (each) => each.held?.runCores)],
    ["leased memory, GB", meanOf(readings, (each) => (each.held === undefined ? undefined : each.held.memoryBytes / BYTES_PER_GB))],
  ];
}

/** `figure` of each of the `readings` that has it, as a mean with one decimal; `unknown` when none has it. PURE. */
function meanOf(readings: readonly Reading[], figure: Figure): string {
  const figures = readings.map((each) => figure(each)).filter((each) => each !== undefined);
  return figures.length === 0 ? "unknown" : mean(figures).toFixed(1);
}

const mean = (figures: readonly number[]): number => figures.reduce((sum, each) => sum + each, 0) / figures.length;

/** What one run's own scope used, over the `readings`. PURE. */
function scopeRows(readings: readonly Reading[]): Row[] {
  const own = readings.flatMap((each) => each.own);
  const isUnread = own.length === 0;
  const above = `${Math.round((own.filter((cores) => cores > HALF_A_CORE).length / own.length) * 100)}%`;
  return [["a run's own scope, cores", isUnread ? "unknown" : mean(own).toFixed(2)], ["a run's own scope above half a core", isUnread ? "unknown" : above]];
}

/** The cores out of reach of waiting work by the old rule and by this one, over the `readings`. PURE. */
function reachRows(readings: readonly Reading[]): Row[] {
  return [
    ["cores out of reach by the old rule (a core a run and the reserve)", meanOf(readings, (each) => (each.held === undefined ? undefined : each.held.runs + each.reserve))],
    ["cores out of reach now (what the runs hold and the reserve)", meanOf(readings, (each) => (each.held === undefined ? undefined : each.held.runCores + each.reserve))],
  ];
}

/** This machine's reads, ended early by Ctrl-C or SIGTERM. */
function liveSeams(): HostUseSeams {
  const stopped = stopSignal();
  const sampling = liveSampleSeams();
  return {
    out: (text) => void process.stdout.write(`${text}\n`),
    sample: () => takeSample(sampling),
    cpu: procCpu,
    budget: askBoard,
    pause: async (ms) => void (await attemptAsync(() => sleep(ms, undefined, { signal: stopped }))),
    stopped,
  };
}

/** What the board's jobserver answers to `budget`. */
const askBoard: HostUseSeams["budget"] = () => onConnection(liveShareSeams(process.env, () => hostSettingsOf(process.env).stateDir), (client) => client.budget(process.pid));

/** A signal that aborts on Ctrl-C or SIGTERM. */
function stopSignal(): AbortSignal {
  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => stop.abort());
  return stop.signal;
}

/** The busy and total CPU time `/proc/stat` counts, and the cores it names. */
function procCpu(): CpuTimes {
  const stat = readFileSync("/proc/stat", "utf8").split("\n");
  const figures = stat[0].trim().split(/\s+/).slice(1, 9).map(Number);
  const total = figures.reduce((sum, each) => sum + each, 0);
  return { total, busy: total - figures[3] - figures[4], cores: stat.filter((each) => /^cpu\d/.test(each)).length };
}
