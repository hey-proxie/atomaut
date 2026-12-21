// @ts-check
/**
 * What each kind of run, and each named heavy command, has taken at its peak (HEY-143), learnt from its scopes: `memory.peak` and `cpu.stat`. The last {@link PEAKS_KEPT} of each key are kept in
 * `<stateDir>/resource-peaks.json`, written when a scope is gone.
 *
 * A RUN IS ITS OWN SCOPES TOGETHER: a heavy command's scope sits beside its run's, not inside it, and is learnt under `cmd:<name>` and reserved by its lease, so the run's peak leaves it out (HEY-172): it is the
 * most its own scopes used at one look (or their `memory.peak`, when that is more). A command is its own scope. A scope seen but once has a memory peak and no CPU figure.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { attempt } from "../../lib/attempt.ts";
import { groupBy } from "../../lib/group-by.ts";
import { isRecord } from "../../lib/is-record.ts";
import type { HostSample, ScopeSample } from "./sample.ts";

/** One finished scope or run: the memory it took, the cores it used on average, and when it was gone. `jobs` is how many jobs a command's lease held, so its memory can be shared out for each (HEY-246); a peak from an earlier release has none. */
export type Peak = Readonly<{ memoryBytes: number; cores: number; at: number; jobs?: number }>;

/** Each key's peaks, oldest first. A key is `run:<role>:<kind>` or `cmd:<name>`. */
export type Peaks = Readonly<Record<string, readonly Peak[]>>;

export const PEAKS_FILE = "resource-peaks.json";

/** The peaks kept of a key. */
export const PEAKS_KEPT = 20;

/** The newest peaks of a key that say what to expect of it: the largest of them (the median, for a key of unknown repository), with {@link HEADROOM} for growth. */
const PEAKS_JUDGED = 5;
const HEADROOM = 1.2;

/** What to expect a key to take, and from how many peaks. */
export type Expected = Readonly<{ memoryBytes: number; cores: number; samples: number }>;

/** What one job of the command known by `key` in `peaks` took, from the newest peaks that say how many jobs made them, with {@link HEADROOM}; null while none does. PURE. */
export function expectedPerJob(peaks: Peaks, key: string): number | null {
  const judged = (peaks[key] ?? []).filter(hasJobs).slice(-PEAKS_JUDGED);
  if (judged.length === 0) return null;
  return Math.ceil(Math.max(...judged.map((peak) => peak.memoryBytes / peak.jobs)) * HEADROOM);
}

/** Whether `peak` says how many jobs made it. PURE. */
const hasJobs = (peak: Peak): peak is Peak & Readonly<{ jobs: number }> => peak.jobs !== undefined && peak.jobs > 0;

/** The key of the heavy command called `name`. PURE. */
export const commandKey = (name: string): string => `cmd:${name}`;

/** `peaks` with `peak` added under `key`, the oldest dropped past {@link PEAKS_KEPT}. PURE. */
export const withPeak = (peaks: Peaks, key: string, peak: Peak): Peaks => ({ ...peaks, [key]: [...(peaks[key] ?? []), peak].slice(-PEAKS_KEPT) });

/** Whether `key` is a run kind whose repository the board could not name, `run:<role>:unknown` or `run:<role>:unknown/<label>` (HEY-172): its peaks mix every repository's. PURE. */
export const isUnknownKind = (key: string): boolean => /^run:[^:]+:unknown(\/|$)/.test(key);

/**
 * What `peaks` say to expect of a run or command known by any of `keys`: the largest over them, or null when none has a history. When every key is of unknown repository the median of the newest peaks is
 * taken instead, since one heavy reading of another repository's run must not be asked of them all (HEY-172). PURE.
 */
export function expectedPeak(peaks: Peaks, keys: readonly string[]): Expected | null {
  const judged = keys.flatMap((key) => (peaks[key] ?? []).slice(-PEAKS_JUDGED));
  if (judged.length === 0) return null;
  const pick = keys.every(isUnknownKind) ? median : (figures: readonly number[]) => Math.max(...figures);
  const figure = (of: (peak: Peak) => number): number => pick(judged.map(of)) * HEADROOM;
  return { memoryBytes: Math.ceil(figure((peak) => peak.memoryBytes)), cores: figure((peak) => peak.cores), samples: judged.length };
}

/** The median of `figures`, the mean of the two middle ones when there is an even number. PURE. */
function median(figures: readonly number[]): number {
  const sorted = [...figures].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** The peaks on file at `stateDir`; none when there is no file or it cannot be read, since they are only learnt figures. */
export function loadPeaks(stateDir: string): Peaks {
  const read = attempt(() => JSON.parse(readFileSync(join(stateDir, PEAKS_FILE), "utf8")) as unknown);
  return read.ok && isRecord(read.value) ? peaksIn(read.value) : {};
}

/** The keys of `file` with the peaks each holds; what is no peak, edited in by hand or half written, is left out, so it cannot break whoever reads them. PURE. */
function peaksIn(file: Record<string, unknown>): Peaks {
  const kept = Object.entries(file).map(([key, value]) => [key, Array.isArray(value) ? value.filter(isPeak) : []] as const);
  return Object.fromEntries(kept.filter(([, peaks]) => peaks.length > 0));
}

/** Whether `value` is a peak. PURE. */
const isPeak = (value: unknown): value is Peak => isRecord(value) && ["memoryBytes", "cores", "at"].every((figure) => Number.isFinite(value[figure])) && (value.jobs === undefined || Number.isFinite(value.jobs));

/** Write `peaks` to the file at `stateDir`, over a neighbour renamed onto it. THROWS when it cannot be written. */
export function savePeaks(stateDir: string, peaks: Peaks): void {
  const path = join(stateDir, PEAKS_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.next`, `${JSON.stringify(peaks)}\n`);
  renameSync(`${path}.next`, path);
}

/** How a live scope is named for learning: a run's unit by the keys of its kind, a command's scope by its command's. None for one the board cannot name. */
export type PeakKeys = Readonly<{ run: (unit: string) => readonly string[]; command: (scope: string) => readonly string[]; jobs?: (scope: string) => number | null }>;

/** Who is told the keys and peak of each run and command that is gone. */
export type PeakRecord = (keys: readonly string[], peak: Peak) => void;

/** What is known of a run or a command while its scopes live: its keys, the most memory, and each scope's CPU time at the first and latest look. */
type Tracked = Readonly<{ keys: readonly string[]; jobs?: number; memoryBytes: number; from: number; to: number; cpu: ReadonlyMap<string, Readonly<{ first: number; last: number }>> }>;

/** The scopes of one look that one tracked run or command is made of, and the memory they make now. */
type Seen = Readonly<{ scopes: readonly ScopeSample[]; memoryBytes: number }>;

/** One look, for one kind of thing tracked: when it was, how one is named, and who is told of one that is gone. */
type Look = Readonly<{ at: number; keys: (name: string) => readonly string[]; jobs?: (name: string) => number | null; record: PeakRecord }>;

/** A learner that is shown each sample, names what lives through `keys`, and hands `record` each run and command that is gone. */
export function peakLearner(keys: PeakKeys, record: PeakRecord): (sample: HostSample) => void {
  const runs = new Map<string, Tracked>();
  const commands = new Map<string, Tracked>();
  return ({ at, scopes }) => {
    follow(runs, runsOf(scopes), { at, record, keys: keys.run });
    follow(commands, commandsOf(scopes), { at, record, keys: keys.command, ...(keys.jobs === undefined ? {} : { jobs: keys.jobs }) });
  };
}

/** Bring `tracked` up to the scopes `seen` at `look`, and record each one that is gone from them. */
function follow(tracked: Map<string, Tracked>, seen: Map<string, Seen>, look: Look): void {
  for (const [name, one] of seen) tracked.set(name, looked(tracked.get(name), one, { ...look, name }));
  for (const [name, gone] of [...tracked].filter(([each]) => !seen.has(each))) {
    finish(gone, look);
    tracked.delete(name);
  }
}

/** Hand `record` the peak of `gone`, over `at` this look, unless it was never named. */
function finish(gone: Tracked, { at, record }: Look): void {
  if (gone.keys.length > 0) record(gone.keys, peakOf(gone, at));
}

/** `tracked`, or a new one, after the scopes `seen` at `look`. A run or command not yet named is asked for its keys again. PURE over its arguments. */
function looked(tracked: Tracked | undefined, seen: Seen, look: Look & Readonly<{ name: string }>): Tracked {
  const named = tracked === undefined || tracked.keys.length === 0 ? look.keys(look.name) : tracked.keys;
  const memoryBytes = Math.max(tracked?.memoryBytes ?? 0, seen.memoryBytes);
  const jobs = look.jobs?.(look.name) ?? tracked?.jobs;
  return { keys: named, ...(jobs === undefined ? {} : { jobs }), memoryBytes, from: tracked?.from ?? look.at, to: look.at, cpu: cpuAfter(tracked, seen) };
}

/** The CPU time of each scope of `tracked`, brought up to the `scopes` seen. PURE. */
function cpuAfter(tracked: Tracked | undefined, { scopes }: Seen): Tracked["cpu"] {
  const cpu = new Map(tracked?.cpu);
  for (const { scope, cpuUsec } of scopes) {
    if (cpuUsec !== null) cpu.set(scope, { first: cpu.get(scope)?.first ?? cpuUsec, last: cpuUsec });
  }
  return cpu;
}

/** The peak of a run or command tracked `from` one time `to` another, with its `memoryBytes`, the `jobs` its lease held and each scope's `cpu`, gone `at` a time. PURE. */
function peakOf({ memoryBytes, from, to, cpu, jobs }: Tracked, at: number): Peak {
  const usec = [...cpu.values()].reduce((sum, { first, last }) => sum + (last - first), 0);
  const wallUsec = (to - from) * 1000;
  return { memoryBytes, cores: wallUsec > 0 ? Math.round((usec / wallUsec) * 100) / 100 : 0, at, ...(jobs === undefined ? {} : { jobs }) };
}

/** The runs of the `scopes` of one look: the run's own scopes of each unit, and the most of what they use together and what they used at most. A heavy command's scope is left out (HEY-172). PURE. */
function runsOf(scopes: readonly ScopeSample[]): Map<string, Seen> {
  const own = scopes.filter((scope) => !isCommandScope(scope));
  return new Map([...groupBy(own, (scope) => scope.unit)].map(([unit, all]) => [unit, { scopes: all, memoryBytes: runBytes(all) }]));
}

/** The memory the own scopes of one run, `all`, make now. PURE. */
function runBytes(all: readonly ScopeSample[]): number {
  const together = all.reduce((sum, scope) => sum + scope.bytes, 0);
  return Math.max(together, ...all.map((scope) => scope.peakBytes));
}

/** Whether `scope`, of the run `unit`, is a heavy command's and not the run's own. PURE. */
const isCommandScope = ({ scope, unit }: ScopeSample): boolean => scope.startsWith(`${unit}-cmd-`);

/** The heavy commands of the `scopes` of one look, each by its scope. PURE. */
const commandsOf = (scopes: readonly ScopeSample[]): Map<string, Seen> =>
  new Map(scopes.filter(isCommandScope).map((scope) => [scope.scope, { scopes: [scope], memoryBytes: scope.peakBytes }]));
