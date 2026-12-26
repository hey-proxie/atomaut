// @ts-check
/**
 * What this host's leases and live runs hold beside what it uses (HEY-446), a line for each sample and then the table. It only reads: the leases and the runs' cores from the jobserver's socket, since the board's HTTP routes answer only to
 * the person's key, and the use from the runs' cgroups and `/proc/stat`. An early end (Ctrl-C, or SIGTERM) still prints the table of the samples taken.
 */
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { attemptAsync } from "../src/lib/attempt.ts";
import { scopeWatch } from "../src/ticket-mode/host-pressure/scope-use.ts";
import { liveSampleSeams, takeSample } from "../src/ticket-mode/host-pressure/sample.ts";
import type { Sample, ScopeSample } from "../src/ticket-mode/host-pressure/sample.types.ts";
import { gigabytes, reserveOf } from "../src/ticket-mode/jobserver/budget.ts";
import { onConnection } from "../src/ticket-mode/jobserver/budget-share.ts";
import { liveShareSeams } from "../src/ticket-mode/jobserver/share-seams.ts";
import { hostSettingsOf } from "../src/ticket-mode/worktree-command.ts";
import type { CpuTimes, HostUseSeams, Reading, Settings } from "./host-use.types.ts";

const USAGE = "usage: node scripts/host-use.ts [--minutes=<n>] [--every=<seconds, at most 30>]";
const MINUTES = 30;
const EVERY_S = 25;
/** A scope's use is taken over the last 30 seconds (`scope-use.ts`), so samples further apart would give none. */
const MOST_EVERY_S = 30;
const HALF_A_CORE = 0.5;
const USAGE_EXIT = 2;

/** Read the host as the flags of `argv` say, and print it; answers the exit code. */
export async function entry(argv: readonly string[], seams: HostUseSeams = liveSeams()): Promise<number> {
  const settings = settingsOf(argv);
  if (settings === null) {
    seams.out(USAGE);
    return USAGE_EXIT;
  }
  const readings = await readingsOf(settings, seams);
  for (const line of table(readings, settings)) seams.out(line);
  return 0;
}

/** The minutes and seconds between samples `argv` names, or null when it names anything else. PURE. */
function settingsOf(argv: readonly string[]): Settings | null {
  const named = new Map(argv.map((each) => /^--(minutes|every)=(\d+(?:\.\d+)?)$/.exec(each)).map((found) => [found?.[1], Number(found?.[2])]));
  if (named.has(undefined)) return null;
  const settings = { minutes: named.get("minutes") ?? MINUTES, everyS: named.get("every") ?? EVERY_S };
  return settings.minutes > 0 && settings.everyS > 0 && settings.everyS <= MOST_EVERY_S ? settings : null;
}

/** A sample of the host every `everyS` seconds for `minutes`, each said as it is taken, until the seams say to stop. The first look only starts the counts. */
async function readingsOf({ minutes, everyS }: Settings, seams: HostUseSeams): Promise<Reading[]> {
  const watch = scopeWatch();
  const look = async (): Promise<Sample> => {
    const sample = await seams.sample();
    return "unavailable" in sample ? sample : watch(sample);
  };
  await look();
  let before = seams.cpu();
  const readings: Reading[] = [];
  const most = Math.max(1, Math.round((minutes * 60) / everyS));
  for (let taken = 0; taken < most && !seams.stopped.aborted; taken++) {
    await seams.pause(everyS * 1000);
    if (seams.stopped.aborted) break;
    const sample = await look();
    const now = seams.cpu();
    const reading = await readingOf({ sample, before, now }, seams);
    before = now;
    readings.push(reading);
    seams.out(line(reading));
  }
  return readings;
}

/** What one sample shows: the busy cores between `before` and `now`, the runs' own scopes of `sample`, and what the board holds. */
async function readingOf({ sample, before, now }: Readonly<{ sample: Sample; before: CpuTimes; now: CpuTimes }>, seams: HostUseSeams): Promise<Reading> {
  const asked = await attemptAsync(() => seams.budget());
  const total = now.total - before.total;
  const busyCores = total > 0 ? ((now.busy - before.busy) / total) * now.cores : 0;
  const own = "unavailable" in sample ? [] : ownCores(sample.scopes);
  const reserve = "unavailable" in sample ? 0 : reserveOf(sample).tokens;
  if (!asked.ok) return { at: sample.at, busyCores, own, reserve };
  return { at: sample.at, busyCores, own, reserve, waiting: (asked.value.waiting ?? []).length, ...(asked.value.held === undefined ? {} : { held: asked.value.held }) };
}

/** The cores each run's own scopes of `scopes` used, its heavy commands' left out. PURE. */
function ownCores(scopes: readonly ScopeSample[]): number[] {
  const units = new Map<string, number>();
  for (const { unit, scope, cores } of scopes) {
    if (cores !== undefined && !scope.startsWith(`${unit}-cmd-`)) units.set(unit, (units.get(unit) ?? 0) + cores);
  }
  return [...units.values()];
}

/** One sample, on a line. PURE. */
function line({ at, busyCores, waiting, held }: Reading): string {
  const board = waiting === undefined ? "the board did not answer" : `${waiting} waiting`;
  const figures = held === undefined ? "" : `, ${held.jobs} leased, ${held.runs} runs hold ${held.runCores}, ${gigabytes(held.memoryBytes)} leased`;
  return `${new Date(at).toISOString()} busy ${busyCores.toFixed(1)}, ${board}${figures}`;
}

const mean = (figures: readonly number[]): number => figures.reduce((sum, each) => sum + each, 0) / figures.length;

/** `figure` of each reading that has it, as a mean with one decimal, then `unit`; `unknown` when none has it. PURE. */
function meanOf(readings: readonly Reading[], figure: (reading: Reading) => number | undefined, unit: string): string {
  const figures = readings.map(figure).filter((each) => each !== undefined);
  return figures.length === 0 ? "unknown" : `${mean(figures).toFixed(1)}${unit}`;
}

/** The table of the `readings` taken over `minutes` every `everyS` seconds. PURE. */
export function table(readings: readonly Reading[], { everyS }: Settings): string[] {
  if (readings.length === 0) return ["no sample was taken"];
  const answered = readings.filter((each) => each.waiting !== undefined);
  const own = readings.flatMap((each) => each.own);
  const above = own.length === 0 ? "unknown" : `${Math.round((own.filter((cores) => cores > HALF_A_CORE).length / own.length) * 100)}%`;
  const rows: [string, string][] = [
    ["samples", `${readings.length}, ${everyS} s apart`],
    ["something waited in", answered.length === 0 ? "unknown" : `${answered.filter((each) => each.waiting! > 0).length} of ${answered.length} samples`],
    ["busy cores", meanOf(readings, (each) => each.busyCores, "")],
    ["leased cores", meanOf(readings, (each) => each.held?.jobs, "")],
    ["runs live", meanOf(readings, (each) => each.held?.runs, "")],
    ["cores the runs hold", meanOf(readings, (each) => each.held?.runCores, "")],
    ["a run's own scope, cores", own.length === 0 ? "unknown" : mean(own).toFixed(2)],
    ["a run's own scope above half a core", above],
    ["leased memory", meanOf(readings, (each) => (each.held === undefined ? undefined : each.held.memoryBytes / 1024 ** 3), " GB")],
    ["cores out of reach by the old rule (a core a run and the reserve)", meanOf(readings, (each) => (each.held === undefined ? undefined : each.held.runs + each.reserve), "")],
    ["cores out of reach now (what the runs hold and the reserve)", meanOf(readings, (each) => (each.held === undefined ? undefined : each.held.runCores + each.reserve), "")],
  ];
  const older = answered.length > 0 && answered.every((each) => each.held === undefined);
  return [...(older ? ["the board is older than this script and does not say what is held"] : []), "| figure | value |", "| -- | -- |", ...rows.map(([name, value]) => `| ${name} | ${value} |`)];
}

/** The busy and total CPU time `/proc/stat` counts, and the cores it names. */
function procCpu(): CpuTimes {
  const stat = readFileSync("/proc/stat", "utf8").split("\n");
  const figures = stat[0]!.trim().split(/\s+/).slice(1, 9).map(Number);
  const total = figures.reduce((sum, each) => sum + each, 0);
  return { total, busy: total - figures[3]! - figures[4]!, cores: stat.filter((each) => /^cpu\d/.test(each)).length };
}

/** This machine's reads, ended early by Ctrl-C or SIGTERM. */
function liveSeams(): HostUseSeams {
  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => stop.abort());
  const sampling = liveSampleSeams();
  const share = liveShareSeams(process.env, () => hostSettingsOf(process.env).stateDir);
  return {
    out: (text) => void process.stdout.write(`${text}\n`),
    sample: () => takeSample(sampling),
    cpu: procCpu,
    budget: () => onConnection(share, (client) => client.budget(process.pid)),
    pause: async (ms) => void (await attemptAsync(() => sleep(ms, undefined, { signal: stop.signal }))),
    stopped: stop.signal,
  };
}
