// @ts-check
/**
 * One look at the host (HEY-143): its pressure stall figures, its memory and swap, its load against its cores, and what each scope of the runs' slice and each service outside it uses. A leaf: the jobserver and the `budget` command both read
 * the host through it.
 *
 * AN UNREADABLE PRESSURE OR MEMORY FILE MAKES THE SAMPLE UNAVAILABLE, never a number standing in for one: a host without PSI (macOS) is then treated as before the jobserver. A scope that cannot be read is only
 * left out, so one that ends while it is read costs nothing else.
 */
import { readFile } from "node:fs/promises";
import { availableParallelism, freemem, loadavg } from "node:os";
import { join } from "node:path";
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { groupBy } from "../../lib/group-by.ts";
import { liveMemorySeams, parseMeminfo, RUN_SCOPE } from "../host-memory/reading.ts";
import type { HostMemory, MemorySeams } from "../host-memory/reading.types.ts";
import { parsePsi, type Psi } from "./psi.ts";

/** How often the board looks at the host. PSI's `avg10` moves on this scale. */
export const SAMPLE_MS = 5_000;

export type Resource = "memory" | "cpu" | "io";

/** One scope of the runs' slice: its own name, the run's unit it counts to, what it holds now (as a service's, the page cache and reclaimable slab left out, HEY-290), the CPU time it has used (null when it cannot be read), and what of it is swapped out (0 when the kernel does not say, HEY-246). */
export type ScopeSample = Readonly<{ scope: string; unit: string; bytes: number; cpuUsec: number | null; swapBytes: number }>;

/** A service outside the runs' slice: its unit's name, what it holds now (the page cache and reclaimable slab the kernel counts as available left out), and the most it has lately used, which is what it uses now until a watch over the looks raises it (`services.ts`). */
export type ServiceSample = Readonly<{ service: string; bytes: number; recentBytes: number }>;

/** The host at `at`, when it can be read. */
export type HostSample = HostMemory & Readonly<{ at: number; psi: Readonly<Record<Resource, Psi>>; load: number; cores: number; scopes: readonly ScopeSample[]; services: readonly ServiceSample[] }>;

/** A host that cannot be read: why, with what a local estimate is made of. */
export type UnreadSample = Readonly<{ at: number; unavailable: string; cores: number; freeBytes: number }>;

export type Sample = HostSample | UnreadSample;

/** What a sample reads through. The memory seams are `reading.ts`'s, so a test names a fake directory for the slice. */
export type SampleSeams = MemorySeams & Readonly<{
  pressure: (resource: Resource) => Promise<string>;
  load: () => number;
  cores: () => number;
  freeBytes: () => number;
  now: () => number;
}>;

/** This machine's reads, with the files `env` names in their place. */
export function liveSampleSeams(env: NodeJS.ProcessEnv = process.env): SampleSeams {
  const pressure = (resource: Resource): Promise<string> => readFile(`/proc/pressure/${resource}`, "utf8");
  return { ...liveMemorySeams(env), pressure, load: () => loadavg()[0]!, cores: availableParallelism, freeBytes: freemem, now: Date.now };
}

/** The host as `seams` read it now. Never rejects. */
export async function takeSample(seams: SampleSeams): Promise<Sample> {
  const read = await attemptAsync(() => hostOf(seams));
  if (read.ok) return read.value;
  return { at: seams.now(), unavailable: messageOf(read.error).split("\n")[0]!, cores: seams.cores(), freeBytes: seams.freeBytes() };
}

/** The host's figures as `seams` read them. THROWS, naming what, when the pressure or memory figures cannot be read. */
async function hostOf(seams: SampleSeams): Promise<HostSample> {
  const [memory, cpu, io] = await Promise.all([psiOf(seams, "memory"), psiOf(seams, "cpu"), psiOf(seams, "io")]);
  const host = parseMeminfo(await seams.meminfo());
  if (host === null) throw new Error("the memory figures lack MemTotal, MemAvailable, SwapTotal or SwapFree");
  return { ...host, at: seams.now(), psi: { memory, cpu, io }, load: seams.load(), cores: seams.cores(), scopes: await scopesOf(seams), services: await servicesOf(seams) };
}

/** The pressure figures of `resource` as `seams` read them. THROWS when they cannot be read or parsed. */
async function psiOf(seams: SampleSeams, resource: Resource): Promise<Psi> {
  const psi = parsePsi(await seams.pressure(resource));
  if (psi === null) throw new Error(`the ${resource} pressure figures cannot be read`);
  return psi;
}

/** Every scope of the runs' slice as `seams` read it now; none when the slice has no directory or cannot be listed. */
async function scopesOf(seams: MemorySeams): Promise<ScopeSample[]> {
  const dir = await seams.sliceDir().catch(() => null);
  if (dir === null) return [];
  const names = await seams.list(dir).catch(() => []);
  const scopes = await Promise.all(names.map((name) => scopeOf(seams, dir, name)));
  return scopes.filter((scope) => scope !== null);
}

/** The scope `name` of the slice at `dir`, read through `seams`, or null for an entry that is no run's scope or whose memory cannot be read, as when it ended before it was: its charge alone would count its page cache (HEY-290). */
async function scopeOf(seams: MemorySeams, dir: string, name: string): Promise<ScopeSample | null> {
  const unit = RUN_SCOPE.exec(name)?.[1];
  if (unit === undefined) return null;
  const read = (file: string): Promise<string> => seams.read(join(dir, name, file)).catch(() => "");
  const [current, stat, cpu, swap] = await Promise.all([read("memory.current"), read("memory.stat"), read("cpu.stat"), read("memory.swap.current")]);
  const charged = wholeNumber(current);
  if (charged === null || stat === "") return null;
  const bytes = heldBytes(charged, stat);
  return { scope: name, unit, bytes, cpuUsec: usageOf(cpu), swapBytes: wholeNumber(swap) ?? 0 };
}

/** How far under the user manager a service is looked for: `app.slice` and a slice or two below it. */
const SERVICE_DEPTH = 4;

/** Every service of the user manager outside the runs' slice, as `seams` read it now; none when the slice has no directory, or none under a user manager. */
async function servicesOf(seams: MemorySeams): Promise<ServiceSample[]> {
  const slice = await seams.sliceDir().catch(() => null);
  const manager = /^.*\/user@\d+\.service(?=\/)/.exec(slice ?? "")?.[0];
  return slice === null || manager === undefined ? [] : servicesUnder({ seams, runs: slice }, manager, SERVICE_DEPTH);
}

/** The services in the slice at `dir` and the slices in it, down to `depth`, as `walk` reads them, leaving out its `runs` slice. */
async function servicesUnder(walk: Readonly<{ seams: MemorySeams; runs: string }>, dir: string, depth: number): Promise<ServiceSample[]> {
  const names = await walk.seams.list(dir).catch(() => []);
  const found = await Promise.all(names.map(async (name) => {
    const path = join(dir, name);
    if (name.endsWith(".service")) return serviceAt(walk.seams, path, name);
    return name.endsWith(".slice") && path !== walk.runs && depth > 0 ? servicesUnder(walk, path, depth - 1) : [];
  }));
  return found.flat();
}

/** The service `name` whose cgroup is at `path`, read through `seams`, as a list of one, or none when it ended before it was read. */
async function serviceAt(seams: MemorySeams, path: string, name: string): Promise<ServiceSample[]> {
  const read = (file: string): Promise<string> => seams.read(join(path, file)).catch(() => "");
  const [current, stat] = await Promise.all([read("memory.current"), read("memory.stat")]);
  const charged = wholeNumber(current);
  if (charged === null) return [];
  const bytes = heldBytes(charged, stat);
  return [{ service: name, bytes, recentBytes: bytes }];
}

/** What a cgroup charged `charged` bytes, with the `memory.stat` text `stat`, holds that the kernel cannot take back. PURE. */
const heldBytes = (charged: number, stat: string): number => Math.max(0, charged - reclaimableOf(stat));

/**
 * The bytes the `memory.stat` file `text` counts that the kernel can take back, so that `MemAvailable` has them already: the file pages of the page cache and the reclaimable slab. A cgroup is charged for
 * the cache of every file it read, which it does not hold, and which would be taken for a spike it is about to repeat. tmpfs pages (`shmem`) are in neither figure, so they stay counted. PURE.
 */
const reclaimableOf = (text: string): number =>
  ["active_file", "inactive_file", "slab_reclaimable"].reduce((sum, name) => sum + Number(new RegExp(`^${name} (\\d+)$`, "m").exec(text)?.[1] ?? 0), 0);

/** What each run of `scopes` uses, over its own scope and its heavy commands', swapped pages counted since a host that has swapped its runs out reads small by `memory.current` alone (HEY-246), the largest first. PURE. */
export function runUsage(scopes: readonly ScopeSample[]): Readonly<{ unit: string; bytes: number }>[] {
  const runs = [...groupBy(scopes, (scope) => scope.unit)].map(([unit, all]) => ({ unit, bytes: all.reduce((sum, scope) => sum + scope.bytes + scope.swapBytes, 0) }));
  return runs.sort((a, b) => b.bytes - a.bytes);
}

/** `text` as a cgroup file writes one number, or null. PURE. */
const wholeNumber = (text: string): number | null => (/^\d+\s*$/.test(text) ? Number(text) : null);

/** The CPU time the `cpu.stat` file `text` counts, or null. PURE. */
function usageOf(text: string): number | null {
  const usage = /^usage_usec (\d+)$/m.exec(text)?.[1];
  return usage === undefined ? null : Number(usage);
}
