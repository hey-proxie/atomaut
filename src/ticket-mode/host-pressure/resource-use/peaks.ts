// @ts-check
/**
 * What each kind of run, and each named heavy command, has held at its peak (HEY-143), learnt from its scopes: what each look shows them to hold, swap included, and `cpu.stat`. The last {@link PEAKS_KEPT} of each key are kept in
 * `<stateDir>/held-memory-peaks.json`, written when a scope is gone.
 *
 * NOT `memory.peak` (HEY-290): the kernel counts page cache in it, which it takes back when others need memory, so a run that read and wrote many files looked far larger than it was.
 *
 * A RUN IS ITS OWN SCOPES TOGETHER: a heavy command's scope sits beside its run's, not inside it, and is learnt under `cmd:<name>` and reserved by its lease, so the run's peak leaves it out (HEY-172): it is the
 * most its own scopes held together at one look, never a sum over looks. A command is its own scope, and the parts of it that live at
 * the same look, as a break check's copies do (HEY-520). The jobs of break-check's own lease are no more than the most copies seen at one look: it may hold more cores than it has copies, and the next check starts a copy for
 * each core. A scope seen but once has a memory peak and no CPU figure.
 *
 * A COMMAND IS ALSO WHAT ITS PROCESS TREE HOLDS IN OTHER CGROUPS (HEY-584, `lease-trees.ts`), and a lease with no scope of its own is learnt from its tree. A command one look could not read records nothing.
 */
import { rm } from "node:fs/promises";
import { join } from "node:path";

import { attempt } from "../../../lib/attempt.ts";
import { present } from "../../../lib/present.ts";
import { readKept, writeKept } from "../../../lib/state-files/kept-writes.ts";
import { groupBy } from "../../../lib/values/group-by.ts";
import { isRecord } from "../../../lib/values/is-record.ts";
import { BREAK_CHECK_LEASE, isPartOfLease } from "../../jobserver/booking/lease-parts.ts";
import { isHeld } from "../../jobserver/resizing/held-back.ts";
import type { ScopeSample } from "../sample.types.ts";
import type { LeaseUse, LeaseUses } from "./lease-trees.types.ts";
import type { Busiest, Expected, LearntLease, Look, LookName, Peak, PeakFigure, PeakKeys, PeakRecord, Peaks, SampleLook, Seen, Stretches, Tracked, WithJobs } from "./peaks.types.ts";



export const PEAKS_FILE = "held-memory-peaks.json";

/** The file of the peaks learnt from `memory.peak` (before HEY-290): never read, and removed once {@link PEAKS_FILE} is written. */
const CHARGED_PEAKS_FILE = "resource-peaks.json";

/** The peaks kept of a key. */
export const PEAKS_KEPT = 20;

/** The newest peaks of a key that say what to expect of it, with {@link HEADROOM} for growth: see {@link expectedPeak} for which of them. */
const PEAKS_JUDGED = 5;
const HEADROOM = 1.2;

/** The shortest time between two looks that a command's use is counted over (HEY-581): a shorter gap would show a peak that was none. */
const STRETCH_LEAST_MS = 4500;

const USEC_PER_MS = 1000;


/** What one job of the command known by `key` in `peaks` took, from the newest peaks that say how many jobs made them, with {@link HEADROOM}; null while none does. PURE. */
export function expectedPerJob(peaks: Peaks, key: string): number | null {
  const judged = (peaks[key] ?? []).filter(hasJobs).slice(-PEAKS_JUDGED);
  if (judged.length === 0) return null;
  return Math.ceil(Math.max(...judged.map((peak) => peak.memoryBytes / peak.jobs)) * HEADROOM);
}

/** Whether `peak` says how many jobs made it. PURE. */
const hasJobs = (peak: Peak): peak is Peak & Readonly<WithJobs> => peak.jobs !== undefined && peak.jobs > 0;

/** The key of the heavy command called `name`. PURE. */
export const commandKey = (name: string): string => `cmd:${name}`;

const LEARNT_PREFIX = "command:";

/** The key of the command that is `command` whatever its run named it (HEY-467). PURE. */
export const learntKey = (command: string): string => `${LEARNT_PREFIX}${command}`;

/** The most commands whose peaks are kept by what they are. */
export const COMMANDS_KEPT = 300;

/** `peaks` with `peak` added under `key`, the oldest dropped past {@link PEAKS_KEPT}, and past {@link COMMANDS_KEPT} the command whose newest is oldest. One of 0 bytes is a reading of the wrong process (HEY-610) and is not added. PURE. */
export const withPeak = (peaks: Peaks, key: string, peak: Peak): Peaks => (peak.memoryBytes === 0 ? peaks : newestCommands({ ...peaks, [key]: [...(peaks[key] ?? []), peak].slice(-PEAKS_KEPT) }));

/** `peaks` with no more than {@link COMMANDS_KEPT} {@link learntKey}s, those measured last. PURE. */
function newestCommands(peaks: Peaks): Peaks {
  const commands = Object.keys(peaks).filter((key) => key.startsWith(LEARNT_PREFIX));
  if (commands.length <= COMMANDS_KEPT) return peaks;
  const newestOf = (key: string): number => present(peaks[key].at(-1), "the newest peak of a command").at;
  const dropped = new Set(commands.toSorted((a, b) => newestOf(a) - newestOf(b)).slice(0, commands.length - COMMANDS_KEPT));
  return Object.fromEntries(Object.entries(peaks).filter(([key]) => !dropped.has(key)));
}

/** Whether `key` is a run kind whose repository the board could not name, `run:<role>:unknown` or `run:<role>:unknown/<label>` (HEY-172): its peaks mix every repository's. PURE. */
export const isUnknownKind = (key: string): boolean => /^run:[^:]+:unknown(\/|$)/.test(key);

/**
 * What `peaks` say to expect of a run or command known by any of `keys`, or null when none has a history. Of the newest peaks of each key one figure is taken, and the largest over the keys: of a run's the second largest, so that one
 * heavy run does not set the figure for the next ones and two do (HEY-290), a key with fewer than three giving its largest; of a round's the median, and a round key with fewer than three peaks is no history, since rounds of one kind are
 * unlike one another and one or two heavy ones must not set the figure of all the others (HEY-450); of a command's the largest, since a lease is a promise about that one command. Keys are not pooled, as a
 * ticket with two labels records one run under both. When every key is of unknown repository the median of the newest peaks of them all is taken instead, since one heavy reading of another repository's run must not be asked of
 * them all (HEY-172). PURE.
 */
export function expectedPeak(peaks: Peaks, keys: readonly string[]): Expected | null {
  const judged = keys.map((key) => ({ key, newest: (peaks[key] ?? []).slice(-PEAKS_JUDGED) })).filter(({ key, newest }) => newest.length >= (isRoundKind(key) ? ROUND_JUDGED_FROM : 1));
  if (judged.length === 0) return null;
  const all = judged.flatMap(({ newest }) => newest);
  const figure = (of: PeakFigure): number => {
    if (keys.every(isUnknownKind)) return median(all.map(of)) * HEADROOM;
    return Math.max(...judged.map(({ key, newest }) => figureOfKey(key, newest.map(of)))) * HEADROOM;
  };
  return { memoryBytes: Math.ceil(figure((peak) => peak.memoryBytes)), cores: figure((peak) => peak.cores), samples: runsIn(all) };
}

/** How many runs or commands made the `peaks`: one recorded under two keys is one (HEY-290). PURE. */
const runsIn = (peaks: readonly Peak[]): number => new Set(peaks.map(({ at, memoryBytes, cores }) => `${at} ${memoryBytes} ${cores}`)).size;

/** The least figures of a run's key for its largest to be passed over. */
const OUTLIER_JUDGED_FROM = 3;

/** The least peaks of a round's key that say anything of the next round (HEY-450). */
const ROUND_JUDGED_FROM = 3;

/** Whether `key` is that of the rounds of one kind. PURE. */
const isRoundKind = (key: string): boolean => key.startsWith("run:round:");

/** The one of the `figures` of `key` that says what to expect of it: the median of a round's; the second largest of another run's, once it has {@link OUTLIER_JUDGED_FROM}, else the largest. PURE. */
function figureOfKey(key: string, figures: readonly number[]): number {
  if (isRoundKind(key)) return median(figures);
  const [largest, second] = figures.toSorted((a, b) => b - a);
  return key.startsWith("run:") && figures.length >= OUTLIER_JUDGED_FROM ? second : largest;
}

/** The median of `figures`, the mean of the two middle ones when there is an even number. PURE. */
function median(figures: readonly number[]): number {
  const sorted = figures.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** The peaks on file at `stateDirectory`; none when there is no file or it cannot be read, since they are only learnt figures. */
export function loadPeaks(stateDirectory: string): Peaks {
  const read = attempt(() => JSON.parse(readKept(join(stateDirectory, PEAKS_FILE)) ?? "{}") as unknown);
  return read.ok && isRecord(read.value) ? peaksIn(read.value) : {};
}

/** The keys of `file` with the peaks each holds; what is no peak, edited in by hand or half written, is left out, so it cannot break whoever reads them. PURE. */
function peaksIn(file: Record<string, unknown>): Peaks {
  const kept = Object.entries(file).map(([key, value]) => [key, Array.isArray(value) ? value.filter(isPeak) : []] as const);
  return Object.fromEntries(kept.filter(([, peaks]) => peaks.length > 0));
}

/** Whether `value` is a peak: one of 0 bytes is none (HEY-610). PURE. */
const isPeak = (value: unknown): value is Peak => isRecord(value) && value.memoryBytes !== 0 && ["memoryBytes", "cores", "at"].every((figure) => Number.isFinite(value[figure])) && (value.jobs === undefined || Number.isFinite(value.jobs)) && (value.busiest === undefined || isBusiest(value.busiest));

/** Whether `value` is the record of a busiest stretch. PURE. */
const isBusiest = (value: unknown): value is Busiest => isRecord(value) && Number.isFinite(value.cores) && Number.isFinite(value.of) && (value.of as number) > 0;

/** Write `peaks` to the file at `stateDirectory`, over a neighbour renamed onto it, and remove the {@link CHARGED_PEAKS_FILE}. THROWS when it cannot be written. */
export function savePeaks(stateDirectory: string, peaks: Peaks): Promise<void> {
  const landed = writeKept(join(stateDirectory, PEAKS_FILE), `${JSON.stringify(peaks)}\n`);
  return removedAfter(landed, join(stateDirectory, CHARGED_PEAKS_FILE));
}






/** A learner that is shown each sample, names what lives through `keys`, and hands `record` each run and command that is gone. */
export function peakLearner(keys: PeakKeys, record: PeakRecord): SampleLook {
  const runs = new Map<string, Tracked>();
  const commands = new Map<string, Tracked>();
  const unscoped = new Map<string, Tracked>();
  return ({ at, scopes, cores, leaseUses = {} }) => {
    const leases = keys.leases?.() ?? [];
    follow(runs, runsOf(scopes), { at, record, keys: keys.run });
    follow(commands, withTrees(commandsOf(scopes), leases, leaseUses), { at, record, hostCores: cores, keys: keys.command, ...(keys.jobs !== undefined && { jobs: keys.jobs }) });
    follow(unscoped, unscopedOf(leases, leaseUses, unscoped), { at, record, ...namedByLease(leases) });
  };
}

/** `commands` with what the tree of each of the `leases` with a scope holds beyond it, by `uses`, added to it: also when the scope is not seen, since a command may leave it empty. PURE. */
function withTrees(commands: Map<string, Seen>, leases: readonly LearntLease[], uses: LeaseUses): Map<string, Seen> {
  const all = new Map(commands);
  for (const { id, scope } of leases) {
    const use = uses[id];
    if (scope !== undefined && use !== undefined) all.set(scope, withTree(all.get(scope) ?? { scopes: [], memoryBytes: 0, parts: 0 }, use));
  }
  return all;
}

/** `seen` with what `use` says of a tree. PURE. */
function withTree(seen: Seen, use: LeaseUse): Seen {
  if ("unread" in use) return { ...seen, unread: true };
  const { holder, outside, inRun, cpu, isElsewhere } = use;
  const memoryBytes = [holder, outside, ...(inRun === undefined ? [] : [inRun])].reduce((sum, { bytes, swapBytes }) => sum + bytes + swapBytes, seen.memoryBytes);
  return { ...seen, memoryBytes, tree: cpu, ...(isElsewhere && { isElsewhere: true as const }) };
}

/** The `leases` with no scope of their own that `uses` shows, or that are `tracked` already: each lives as long as its lease, whether this look shows its tree or not. PURE. */
function unscopedOf(leases: readonly LearntLease[], uses: LeaseUses, tracked: ReadonlyMap<string, Tracked>): Map<string, Seen> {
  const nothing: Seen = { scopes: [], memoryBytes: 0, parts: 0 };
  const seen = leases.filter(({ id, scope }) => scope === undefined && (uses[id] !== undefined || tracked.has(id)));
  return new Map(seen.map(({ id }) => [id, uses[id] === undefined ? nothing : withTree(nothing, uses[id])]));
}

/** The keys and jobs of each of the `leases` with no scope, by its id. */
function namedByLease(leases: readonly LearntLease[]): Pick<Look, "keys" | "jobs"> {
  const byId = new Map(leases.map((lease) => [lease.id, lease]));
  return { keys: (id) => byId.get(id)?.keys ?? [], jobs: (id) => byId.get(id)?.jobs ?? null };
}

/** Bring `tracked` up to the scopes `seen` at `look`, and record each one that is gone from them. */
function follow(tracked: Map<string, Tracked>, seen: Map<string, Seen>, look: Look): void {
  for (const [name, one] of seen) tracked.set(name, looked(tracked.get(name), one, { ...look, name }));
  const departed = [...tracked].filter(([each]) => !seen.has(each));
  for (const [name, gone] of departed) {
    finish(gone, look);
    tracked.delete(name);
  }
}

/** Hand `record` the peak of `gone`, over `at` this look, unless it was never named, or one look could not read it: a low peak lets a second large job in (HEY-584). */
function finish(gone: Tracked, { at, record }: Look): void {
  if (gone.keys.length > 0 && gone.unread !== true) record(gone.keys, peakOf(gone, at));
}

/** `tracked`, or a new one, after the scopes `seen` at `look`. A run or command not yet named is asked for its keys again. PURE over its arguments. */
function looked(tracked: Tracked | undefined, seen: Seen, look: Look & Readonly<LookName>): Tracked {
  const named = tracked === undefined || tracked.keys.length === 0 ? look.keys(look.name) : tracked.keys;
  const memoryBytes = Math.max(tracked?.memoryBytes ?? 0, seen.memoryBytes);
  const jobs = look.jobs?.(look.name) ?? tracked?.jobs;
  const parts = Math.max(tracked?.parts ?? 0, seen.parts);
  return { keys: named, ...(jobs !== undefined && { jobs }), ...everSeen(tracked, seen), parts, memoryBytes, from: tracked?.from ?? look.at, to: look.at, cpu: cpuAfter(tracked, seen), ...stretchesAfter(tracked, seen, look) };
}

/** Whether any look, of those `tracked` or this one `seen`, could not read it or showed another cgroup. PURE. */
const everSeen = (tracked: Tracked | undefined, seen: Seen): Pick<Tracked, "unread" | "isElsewhere"> => ({ ...((tracked?.unread ?? seen.unread) && { unread: true as const }), ...((tracked?.isElsewhere ?? seen.isElsewhere) && { isElsewhere: true as const }) });

/** The busiest stretch of a command `tracked`, brought up to what is seen of its `scopes`, the first its `own`, at the time `at`; nothing for a run, which names no `hostCores`, or for a scope that cannot be read. PURE. */
function stretchesAfter(tracked: Tracked | undefined, { scopes }: Seen, { at, hostCores }: Look): Stretches {
  const own = scopes[0];
  const kept: Stretches = { ...(tracked?.counted !== undefined && { counted: tracked.counted }), ...(tracked?.busiest !== undefined && { busiest: tracked.busiest }) };
  if (hostCores === undefined || own === undefined || own.cpuUsec === null) return kept;
  const counted = { at, usec: own.cpuUsec };
  if (kept.counted === undefined) return { ...kept, counted };
  const ms = at - kept.counted.at;
  if (ms < STRETCH_LEAST_MS) return kept;
  const cores = Math.round(((counted.usec - kept.counted.usec) / (ms * USEC_PER_MS)) * 100) / 100;
  if (cores <= (kept.busiest?.cores ?? -1)) return { ...kept, counted };
  return { counted, busiest: { cores, of: own.quota ?? hostCores, ...(isHeld(own) && { held: true as const }) } };
}

/** The CPU time of each scope of `tracked`, brought up to the `scopes` seen and the cgroups of their `tree`. PURE. */
function cpuAfter(tracked: Tracked | undefined, { scopes, tree = [] }: Seen): Tracked["cpu"] {
  const cpu = new Map(tracked?.cpu);
  for (const { scope, cpuUsec } of [...scopes, ...tree.map(({ cgroup, usec }) => ({ scope: cgroup, cpuUsec: usec }))]) {
    if (cpuUsec !== null) cpu.set(scope, { first: cpu.get(scope)?.first ?? cpuUsec, last: cpuUsec });
  }
  return cpu;
}

/** The peak of `tracked`, a run or command tracked `from` one time `to` another, with its `memoryBytes`, the `jobs` that made it and each scope's `cpu`, gone `at` a time. PURE. */
function peakOf(tracked: Tracked, at: number): Peak {
  const { memoryBytes, from, to, cpu, parts, busiest, isElsewhere } = tracked;
  const jobs = jobsOf(tracked);
  const usec = cpu.values().reduce((sum, { first, last }) => sum + (last - first), 0);
  const wallUsec = (to - from) * 1000;
  return { memoryBytes, cores: wallUsec > 0 ? Math.round((usec / wallUsec) * 100) / 100 : 0, at, ...(jobs !== undefined && { jobs }), ...(busiest !== undefined && parts === 0 && isElsewhere !== true && { busiest }) };
}

/** The jobs that made the memory of `tracked`: the `jobs` its lease held, but for break-check's own lease, told by its `keys`, no more than the copies it had (`parts`), when any were seen. PURE. */
function jobsOf({ keys, jobs, parts }: Tracked): number | undefined {
  const isByCopy = parts > 0 && keys.includes(commandKey(BREAK_CHECK_LEASE));
  return jobs !== undefined && isByCopy ? Math.min(jobs, parts) : jobs;
}

/** The runs of the `scopes` of one look: the run's own scopes of each unit, and what they hold together. A heavy command's scope is left out (HEY-172). PURE. */
function runsOf(scopes: readonly ScopeSample[]): Map<string, Seen> {
  const own = scopes.filter((scope) => !isCommandScope(scope));
  return new Map([...groupBy(own, (scope) => scope.unit)].map(([unit, all]) => [unit, { scopes: all, memoryBytes: heldTogether(all), parts: 0 }]));
}

/** What the `scopes` of one run or command hold now, swapped pages counted. PURE. */
const heldTogether = (scopes: readonly ScopeSample[]): number => scopes.reduce((sum, scope) => sum + scope.bytes + scope.swapBytes, 0);

/** Whether `scope`, of the run `unit`, is a heavy command's and not the run's own. PURE. */
const isCommandScope = ({ scope, unit }: ScopeSample): boolean => scope.startsWith(`${unit}-cmd-`);

/** The heavy commands of the `scopes` of one look, each by its own scope's name, with the parts of it and what they hold together. A part whose owner is not in the look is by itself. PURE. */
function commandsOf(scopes: readonly ScopeSample[]): Map<string, Seen> {
  const commands = scopes.filter(isCommandScope);
  const ownerOf = ({ scope }: ScopeSample): string => commands.find((owner) => isPartOfLease(scope, owner.scope))?.scope ?? scope;
  return new Map([...groupBy(commands, ownerOf)].map(([name, all]) => [name, { scopes: all, memoryBytes: heldTogether(all), parts: all.length - 1 }]));
}

async function removedAfter(landed: Promise<void>, path: string): Promise<void> {
  await landed;
  await rm(path, { force: true });
}
