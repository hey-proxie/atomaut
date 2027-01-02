// @ts-check
/**
 * The CPU figures of the run scopes, written to the board's journal every 5 minutes (HEY-717). The monitoring store collects that journal, so a verifier run on another host reads them with `atomaut ticket:journal`.
 * The kernel's counters are cumulative, so two lines of one scope give a span and no state is kept: a restart writes one extra set. The pass starts a write and does not wait for it. A host with no runs' slice writes nothing.
 * @module
 */
import { join } from "node:path";

import { runningToolVersion } from "../../install/tool-copy/tool-versions.ts";
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { endingWith } from "../../lib/running-work.ts";
import { DOCTOR_ROWS_ENV } from "../doctor-rows/write.ts";
import { liveMemorySeams } from "../host-memory/reading.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import { log } from "../pool/pool-state.ts";
import { bareScopeName, nameOf } from "../run-scope/end-left-scopes/scope-names.ts";
import { hostLine, runLine } from "./lines.ts";
import type { FiguresState, HostPressure, RunFigures, ScopeFigures, ScopeFiguresReads } from "./write.types.ts";

export const WRITE_EVERY_MS = 5 * 60_000;
const HOST_PRESSURE = "/proc/pressure/cpu";

/** This machine's reads, for the release this board runs. */
export const liveScopeFiguresReads = (): ScopeFiguresReads => ({ ...liveMemorySeams(), release: runningToolVersion() ?? "checkout" });

/** The `reads` a board in `environment` writes its figures from, as the pool's `scopeFigures` takes them: none on a board that is no host to read, which {@link DOCTOR_ROWS_ENV} says. PURE. */
export const scopeFiguresSeam = (environment: Readonly<Record<string, string | undefined>>, reads: ScopeFiguresReads): Pick<PoolDependencies, "scopeFigures"> =>
  (environment[DOCTOR_ROWS_ENV] === "off" ? {} : { scopeFigures: reads });

const states = new WeakMap<PoolContext, FiguresState>();

/** Start writing the figures of the board of `context`, when they are due and no write is under way. Not waited for. A pool made without `deps.scopeFigures` writes none. */
export function writeScopeFigures(context: PoolContext): void {
  const { scopeFigures: reads } = context.deps;
  if (reads === undefined) return;
  const state = states.get(context) ?? { at: -Infinity, pending: null };
  states.set(context, state);
  if (state.pending !== null || context.now() - state.at < WRITE_EVERY_MS) return;
  state.at = context.now();
  state.pending = endingWith(write(reads), () => { state.pending = null; });
}

/** Settles once the write {@link writeScopeFigures} last started for `context` has ended (at once when none is under way). */
export const scopeFiguresSettled = (context: PoolContext): Promise<void> => states.get(context)?.pending ?? Promise.resolve();

/** Log the host line and each run's, read through `reads`. A slice that systemd does not name is no host to read, and one that cannot be listed is said: neither logs a figure. */
async function write(reads: ScopeFiguresReads): Promise<void> {
  const slice = await attemptAsync(() => reads.sliceDir());
  if (slice.ok && slice.value !== null) await writeSlice(reads, slice.value);
}

/** Log the lines of the runs' slice at `directory`, read through `reads`. */
async function writeSlice(reads: ScopeFiguresReads, directory: string): Promise<void> {
  const names = await attemptAsync(() => reads.list(directory));
  if (!names.ok) return log(`the runs' slice cannot be listed, so no scope figures are written: ${messageOf(names.error)}`);
  const [runs, pressure] = await Promise.all([runsOf(reads, directory, names.value), textOf(reads, HOST_PRESSURE)]);
  log(hostLine({ release: reads.release, runs: runs.length, ...hostPressureOf(pressure) }));
  for (const run of runs) log(runLine(run));
}

/** The figures of each run scope among `names` in `directory`, read through `reads`. A run of which nothing could be read, as when it ended first, is not one. */
async function runsOf(reads: ScopeFiguresReads, directory: string, names: readonly string[]): Promise<RunFigures[]> {
  const runs = await Promise.all(names.map((name) => runOf(reads, directory, name)));
  return runs.filter((run) => run !== null);
}

async function runOf(reads: ScopeFiguresReads, directory: string, name: string): Promise<RunFigures | null> {
  const parsed = nameOf(name);
  const bareName = bareScopeName(name);
  if (parsed === null || bareName === null) return null;
  const [run, bare] = await Promise.all([scopeOf(reads, join(directory, name)), scopeOf(reads, join(directory, bareName))]);
  const isUnread = Object.keys(run).length === 0 && Object.keys(bare).length === 0;
  return isUnread ? null : { unit: parsed.unit, since: parsed.time, run, bare };
}

/** What the files of the scope at `path` say, read through `reads`. */
async function scopeOf(reads: ScopeFiguresReads, path: string): Promise<ScopeFigures> {
  const [pressure, stat] = await Promise.all([textOf(reads, join(path, "cpu.pressure")), textOf(reads, join(path, "cpu.stat"))]);
  const read = { waitUsec: someTotalOf(pressure), throttledUsec: statOf(stat, "throttled_usec"), periods: statOf(stat, "nr_periods"), stopped: statOf(stat, "nr_throttled") };
  return Object.fromEntries(Object.entries(read).filter(([, value]) => value !== undefined));
}

/** The text of `path` as `reads` read it, or an empty one when it cannot be read. */
async function textOf(reads: ScopeFiguresReads, path: string): Promise<string> {
  const read = await attemptAsync(() => reads.read(path));
  return read.ok ? read.value : "";
}

const hostPressureOf = (text: string): HostPressure => ({ cpuSomeUsec: someTotalOf(text), cpuSomeAvg300: numberOf(/^some .*\bavg300=([\d.]+)/m, text) });

/** The `some total` of a pressure file's `text`, in microseconds. PURE. */
const someTotalOf = (text: string): number | undefined => numberOf(/^some .*\btotal=(\d+)/m, text);

/** The `name` figure of a `cpu.stat` file's `text`. PURE. */
const statOf = (text: string, name: string): number | undefined => numberOf(new RegExp(String.raw`^${name} (\d+)$`, "m"), text);

function numberOf(pattern: RegExp, text: string): number | undefined {
  const found = pattern.exec(text)?.[1];
  return found === undefined ? undefined : Number(found);
}
