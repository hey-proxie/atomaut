// @ts-check
/**
 * One look at the host (HEY-143): its pressure stall figures, its memory and swap, its load against its cores, and what each scope of the runs' slice and each service outside it uses. A leaf: the jobserver and the `budget` command both read
 * the host through it.
 *
 * AN UNREADABLE PRESSURE OR MEMORY FILE MAKES THE SAMPLE UNAVAILABLE, never a number standing in for one: a host without PSI (macOS) is then treated as before the jobserver. A scope that cannot be read is only
 * left out, so one that ends while it is read costs nothing else.
 */
import { readFile } from "node:fs/promises";
import { cpus, freemem, loadavg } from "node:os";
import { basename, join } from "node:path";

import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { present } from "../../lib/present.ts";
import { groupBy } from "../../lib/values/group-by.ts";
import { liveMemorySeams, parseMeminfo, RUN_SCOPE } from "../host-memory/reading.ts";
import type { MemorySeams } from "../host-memory/reading.types.ts";
import { parseProcessorStat } from "./host-readings/processor-use.ts";
import type { ProcessorStat } from "./host-readings/processor-use.types.ts";
import { parsePsi } from "./host-readings/psi.ts";
import type { Psi } from "./host-readings/psi.types.ts";
import { liveProcSeams } from "./host-readings/run-processes.ts";
import { isHeldToShare, quotaCores, readRunnable } from "./host-readings/runnable.ts";
import { CPU_SOME_MARK } from "./marks/cpu-some-mark.ts";
import type { HostSample, Judged, Resource, Sample, SampleSeams, ScopeSample, ServiceRead, ServiceSample, ServiceWalk, UnitUsage } from "./sample.types.ts";

/** How often the board looks at the host. PSI's `avg10` moves on this scale. */
export const SAMPLE_MS = 5000;








/** The pressure file of `resource` on this machine. */
const readPressure = (resource: Resource): Promise<string> => readFile(`/proc/pressure/${resource}`, "utf8");

/** This machine's reads, with the files `environment` names in their place. Its cores are counted by `cpus()`, since `availableParallelism()` gives a limited caller its quota (HEY-477). */
export function liveSampleSeams(environment: NodeJS.ProcessEnv = process.env): SampleSeams {
  return { ...liveMemorySeams(environment), pressure: readPressure, load: () => loadavg()[0], cores: () => cpus().length, freeBytes: freemem, now: Date.now, processorStat: () => readFile("/proc/stat", "utf8"), children: liveProcSeams().children, procs: liveProcSeams() };
}

/** The host as `seams` read it now. Never rejects. */
export async function takeSample(seams: SampleSeams): Promise<Sample> {
  const read = await attemptAsync(() => hostOf(seams));
  if (read.ok) return read.value;
  return { at: seams.now(), unavailable: messageOf(read.error).split("\n", 1)[0], cores: seams.cores(), freeBytes: seams.freeBytes() };
}

/** The host's figures as `seams` read them. THROWS, naming what, when the pressure or memory figures cannot be read. */
async function hostOf(seams: SampleSeams): Promise<HostSample> {
  const [memory, cpu, io] = await Promise.all([psiOf(seams, "memory"), psiOf(seams, "cpu"), psiOf(seams, "io")]);
  const host = parseMeminfo(await seams.meminfo());
  if (host === null) throw new Error("the memory figures lack MemTotal, MemAvailable, SwapTotal or SwapFree");
  const [load, cores, processors] = [seams.load(), seams.cores(), await processorsOf(seams)];
  const reads: Judged = { cores, isAsked: isContended({ load, cores }, cpu.some.avg10) };
  const [scopes, found] = await Promise.all([scopesOf(seams, reads), servicesOf(seams, reads)]);
  return { ...host, at: seams.now(), psi: { memory, cpu, io }, load, cores, scopes, ...serviceFigures(found), ...processorFigures(processors) };
}

/** Whether a host with this `load` for its `cores` and this `cpu some` (`cpuSome`, percent) may be judged contended, so that what is held to a share, and the share of the processors in use, can change what is said of it. PURE. */
export const isContended = ({ load, cores }: Pick<HostSample, "load" | "cores">, cpuSome: number): boolean => load > cores || cpuSome >= CPU_SOME_MARK;

/** The fields a sample takes from the services `found`. PURE. */
function serviceFigures(found: readonly ServiceRead[]): Pick<HostSample, "services" | "unreadServices"> {
  const services = found.filter((each): each is ServiceSample => !("unread" in each));
  const unreadServices = found.filter((each) => "unread" in each).map(({ service }) => service);
  return { services, ...(unreadServices.length > 0 && { unreadServices }) };
}

/** What `/proc/stat` says as `seams` read it, or null when it cannot be read: the share in use is then not known. */
export async function processorsOf(seams: SampleSeams): Promise<ProcessorStat | null> {
  const read = seams.processorStat;
  if (read === undefined) return null;
  const attempted = await attemptAsync(() => read());
  return attempted.ok ? parseProcessorStat(attempted.value) : null;
}

/** The fields a sample takes from `stat`. PURE. */
const processorFigures = (stat: ProcessorStat | null): Pick<HostSample, "processors" | "runnable"> =>
  stat === null ? {} : { processors: stat.ticks, ...(stat.runnable !== null && { runnable: stat.runnable }) };

/** The pressure figures of `resource` as `seams` read them. THROWS when they cannot be read or parsed. */
async function psiOf(seams: SampleSeams, resource: Resource): Promise<Psi> {
  const psi = parsePsi(await seams.pressure(resource));
  if (psi === null) throw new Error(`the ${resource} pressure figures cannot be read`);
  return psi;
}

/** Every scope of the runs' slice as `seams` read it now, its processes read as `judged` says; none when the slice has no directory or cannot be listed. */
async function scopesOf(seams: SampleSeams, judged: Judged): Promise<ScopeSample[]> {
  const attemptedDirectory = await attemptAsync(() => seams.sliceDir());
  const directory = attemptedDirectory.ok ? attemptedDirectory.value : null;
  if (directory === null) return [];
  const attemptedNames = await attemptAsync(() => seams.list(directory));
  const names = attemptedNames.ok ? attemptedNames.value : [];
  const scopes = await Promise.all(names.map((name) => scopeOf(seams, join(directory, name), judged)));
  return scopes.filter((scope) => scope !== null);
}

/** The scope whose cgroup is at `path`, read through `seams` and `judged` by, or null for an entry that is no run's scope or whose memory cannot be read, as when it ended before it was: its charge alone would count its page cache (HEY-290). */
async function scopeOf(seams: SampleSeams, path: string, judged: Judged): Promise<ScopeSample | null> {
  const name = basename(path);
  const unit = RUN_SCOPE.exec(name)?.[1];
  if (unit === undefined) return null;
  const read = (file: string): Promise<string> => textOf(seams, join(path, file));
  const [current, stat, cpu, swap] = await Promise.all([read("memory.current"), read("memory.stat"), read("cpu.stat"), read("memory.swap.current")]);
  const charged = wholeNumber(current);
  if (charged === null || stat === "") return null;
  const bytes = heldBytes(charged, stat);
  return { scope: name, unit, bytes, cpuUsec: usageOf(cpu), ...periodsOf(cpu), swapBytes: wholeNumber(swap) ?? 0, ...(await shareOf(seams, path, judged)) };
}

/**
 * How the scope at `directory`, read through `seams`, waits for the CPU, the quota it has, and whether it is held to a share; and, when `judged` asks for its processes, what is runnable in it. They are asked for only when what they say
 * can change a judgement, so a look at a quiet host costs two small files a scope.
 */
async function shareOf(seams: SampleSeams, directory: string, judged: Judged): Promise<Pick<ScopeSample, "cpuSome" | "runnable" | "isHeld" | "quota">> {
  const { cores, isAsked } = judged;
  const [pressure, max] = await Promise.all(["cpu.pressure", "cpu.max"].map((file) => textOf(seams, join(directory, file))));
  const counted = isAsked && seams.children !== undefined ? await readRunnable({ read: seams.read, children: seams.children, procRoot: "/proc" }, directory, cores) : null;
  const quota = quotaCores(max);
  const isHeld = isHeldToShare({ quota, counted, cores });
  return { ...cpuSomeOf(pressure), ...(quota !== null && { quota }), ...(counted !== null && { runnable: counted.runnable }), ...(isHeld && { isHeld }) };
}

/** The `cpu some` figure the pressure file text `text` gives, when it gives one. PURE. */
function cpuSomeOf(text: string): Pick<ScopeSample, "cpuSome"> {
  const psi = parsePsi(text);
  return psi === null ? {} : { cpuSome: psi.some.avg10 };
}

/** The text of `path` read through `seams`, or an empty text when it cannot be read. */
async function textOf(seams: MemorySeams, path: string): Promise<string> {
  const attempted = await attemptAsync(() => seams.read(path));
  return attempted.ok ? attempted.value : "";
}

/** How far under the user manager a service is looked for: `app.slice` and a slice or two below it. */
const SERVICE_DEPTH = 4;

/**
 * Every service of the user manager outside the runs' slice, and every one directly under `system.slice`, such as a model's server (HEY-552), as `seams` read it now and `judged` by; none when the slice has no
 * directory, or none under a user manager.
 */
async function servicesOf(seams: SampleSeams, judged: Judged): Promise<ServiceRead[]> {
  const attemptedSlice = await attemptAsync(() => seams.sliceDir());
  const slice = attemptedSlice.ok ? attemptedSlice.value : null;
  const manager = /^.*\/user@\d+\.service(?=\/)/.exec(slice ?? "")?.[0];
  if (slice === null || manager === undefined) return [];
  const walk = { seams, runs: slice, judged };
  const root = /^(.*)\/user\.slice\/user-\d+\.slice\/user@/.exec(slice)?.[1];
  const system = root === undefined ? Promise.resolve([]) : servicesUnder(walk, join(root, "system.slice"), 0);
  const [own, others] = await Promise.all([servicesUnder(walk, manager, SERVICE_DEPTH), system]);
  return mergedByName([...own, ...others.map(memoryOnly)]);
}

/** A system service as `found`, with no word of its CPU: it is read for its memory, and the CPU stall is judged by the runs and the user's services as before (HEY-552). PURE. */
const memoryOnly = (found: ServiceRead): ServiceRead => ("unread" in found ? found : { service: found.service, bytes: found.bytes, recentBytes: found.recentBytes });

/** `found` with one entry a name: the history and the leases know a service by its name, and a user and a system one can share it (HEY-552). PURE. */
const mergedByName = (found: readonly ServiceRead[]): ServiceRead[] => groupBy(found, (each) => each.service).values().map(addedUp).toArray();

/** What the services `named` alike hold, added up; only their name when the `memory.stat` of one could not be read, since the rest alone would be too little (HEY-553). PURE. */
function addedUp(named: readonly ServiceRead[]): ServiceRead {
  const first = present(named[0], "a service of the name");
  const read = named.filter((each): each is ServiceSample => !("unread" in each));
  if (read.length < named.length) return { service: first.service, unread: true };
  const bytes = read.reduce((sum, each) => sum + each.bytes, 0);
  return { ...present(read[0], "a read service of the name"), bytes, recentBytes: bytes };
}

/** The services in the slice at `directory` and the slices in it, down to `depth`, as `walk` reads them, leaving out its `runs` slice. */
async function servicesUnder(walk: Readonly<ServiceWalk>, directory: string, depth: number): Promise<ServiceRead[]> {
  const attemptedNames = await attemptAsync(() => walk.seams.list(directory));
  const names = attemptedNames.ok ? attemptedNames.value : [];
  const found = await Promise.all(names.map(async (name) => {
    const path = join(directory, name);
    if (name.endsWith(".service")) return serviceAt(walk, path);
    return name.endsWith(".slice") && path !== walk.runs && depth > 0 ? servicesUnder(walk, path, depth - 1) : [];
  }));
  return found.flat();
}

/** The service whose cgroup is at `path`, read as `walk` reads, as a list of one, or none when it ended before it was read. One whose `memory.stat` cannot be read has no figure, since its charge alone would count its page cache (HEY-553). */
async function serviceAt(walk: Readonly<ServiceWalk>, path: string): Promise<ServiceRead[]> {
  const { seams, judged } = walk;
  const name = basename(path);
  const [current, stat] = await Promise.all([textOf(seams, join(path, "memory.current")), textOf(seams, join(path, "memory.stat"))]);
  const charged = wholeNumber(current);
  if (charged === null) return [];
  if (stat === "") return [{ service: name, unread: true }];
  const bytes = heldBytes(charged, stat);
  const share = await shareOf(seams, path, judged);
  return [{ service: name, bytes, recentBytes: bytes, ...ofService(share) }];
}

/** What a service keeps of its `share`: its runnable processes are no run's, so they are not counted. PURE. */
function ofService(share: Pick<ScopeSample, "cpuSome" | "isHeld">): Pick<ServiceSample, "cpuSome" | "isHeld"> {
  const { cpuSome, isHeld } = share;
  return { ...(cpuSome !== undefined && { cpuSome }), ...(isHeld !== undefined && { isHeld }) };
}

/** What a cgroup charged `charged` bytes, with the `memory.stat` text `stat`, holds that the kernel cannot take back. PURE. */
export const heldBytes = (charged: number, stat: string): number => Math.max(0, charged - reclaimableOf(stat));

/**
 * The bytes the `memory.stat` file `text` counts that the kernel can take back, so that `MemAvailable` has them already: the file pages of the page cache and the reclaimable slab. A cgroup is charged for
 * the cache of every file it read, which it does not hold, and which would be taken for a spike it is about to repeat. tmpfs pages (`shmem`) are in neither figure, so they stay counted. PURE.
 */
const reclaimableOf = (text: string): number =>
  ["active_file", "inactive_file", "slab_reclaimable"].reduce((sum, name) => sum + Number(new RegExp(String.raw`^${name} (\d+)$`, "m").exec(text)?.[1] ?? 0), 0);

/** What each run of `scopes` uses, over its own scope and its heavy commands', swapped pages counted since a host that has swapped its runs out reads small by `memory.current` alone (HEY-246), the largest first. PURE. */
export function runUsage(scopes: readonly ScopeSample[]): Readonly<UnitUsage>[] {
  const runs = [...groupBy(scopes, (scope) => scope.unit)].map(([unit, all]) => ({ unit, bytes: all.reduce((sum, scope) => sum + scope.bytes + scope.swapBytes, 0) }));
  return runs.toSorted((a, b) => b.bytes - a.bytes);
}

/** `text` as a cgroup file writes one number, or null. PURE. */
const wholeNumber = (text: string): number | null => (/^\d+\s*$/.test(text) ? Number(text) : null);

/** The quota periods the `cpu.stat` file `text` counts, and those it was throttled in; neither where the scope has no CPU controller. PURE. */
function periodsOf(text: string): Pick<ScopeSample, "periods" | "throttled"> {
  const [periods, throttled] = ["nr_periods", "nr_throttled"].map((name) => new RegExp(String.raw`^${name} (\d+)$`, "m").exec(text)?.[1]);
  return periods === undefined || throttled === undefined ? {} : { periods: Number(periods), throttled: Number(throttled) };
}

/** The CPU time the `cpu.stat` file `text` counts, or null. PURE. */
function usageOf(text: string): number | null {
  const usage = /^usage_usec (\d+)$/m.exec(text)?.[1];
  return usage === undefined ? null : Number(usage);
}
