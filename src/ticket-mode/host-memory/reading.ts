// @ts-check
/**
 * The host's memory and what each run uses of it (HEY-141): `/proc/meminfo`, and the `memory.current` of every scope in the runs' slice. A leaf: the pool, `GET /api/host` and the watchdog all read through it.
 *
 * AN UNREADABLE `meminfo` IS NO READING, never a number standing in for one. A slice or a scope that cannot be read costs only the runs: the host's figures still hold starts, and the card names no run.
 */
import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { RUNS_SLICE } from "../../install/service-memory.ts";
import { MEMINFO_ENV, MEMINFO_PATH } from "../../spawn-memory-floor.ts";
import { attemptAsync, messageOf } from "../../lib/attempt.ts";

/** A test may name the runs' cgroup directory here, which lets it read one without a slice. The host never sets it. */
export const RUNS_CGROUP_ENV = "AGENT_ORG_RUNS_CGROUP";

const CGROUP_ROOT = "/sys/fs/cgroup";
const SYSTEMCTL_MS = 5_000;
const BYTES_PER_KB = 1024;

/** The host's memory and swap, in bytes. */
export type HostMemory = Readonly<{ totalBytes: number; availableBytes: number; swapTotalBytes: number; swapFreeBytes: number }>;

/** What one run's scopes use: `unit` is the run's unit name (`scope.ts`'s `runUnitName`), over its own scope and its heavy commands'. */
export type RunMemory = Readonly<{ unit: string; bytes: number }>;

/** A reading of the host and its runs, the largest run first; or why there is none. */
export type MemoryReading = (HostMemory & Readonly<{ runs: readonly RunMemory[] }>) | Readonly<{ unavailable: string }>;

/** What a reading reads through. `sliceDir` is null when the runs' slice has no directory. */
export type MemorySeams = Readonly<{
  meminfo: () => Promise<string>;
  sliceDir: () => Promise<string | null>;
  list: (path: string) => Promise<readonly string[]>;
  read: (path: string) => Promise<string>;
}>;

/** A run's scope, or a heavy command's: the unit is what comes before the first `-` after `agent-org-run-`, which a run's id cannot hold. */
export const RUN_SCOPE = /^(agent-org-run-[^-]+)-.*\.scope$/;

/** The machine's memory and its runs' as they are now. */
export const readLiveMemory = (): Promise<MemoryReading> => readMemory(liveMemorySeams());

/** The host's memory as `seams` read it now. */
export async function readMemory(seams: MemorySeams): Promise<MemoryReading> {
  const text = await attemptAsync(() => seams.meminfo());
  if (!text.ok) return { unavailable: `the memory figures could not be read (${messageOf(text.error).split("\n")[0]})` };
  const host = parseMeminfo(text.value);
  return host === null ? { unavailable: "the memory figures lack MemTotal, MemAvailable, SwapTotal or SwapFree" } : { ...host, runs: await readRuns(seams) };
}

/** The host's figures from `text`, that of `/proc/meminfo`, or null when a line it needs is not there. PURE. */
export function parseMeminfo(text: string): HostMemory | null {
  const bytes = (name: string): number | null => {
    const kb = new RegExp(`^${name}:\\s+(\\d+)\\s+kB\\s*$`, "m").exec(text)?.[1];
    return kb === undefined ? null : Number(kb) * BYTES_PER_KB;
  };
  const figures = ["MemTotal", "MemAvailable", "SwapTotal", "SwapFree"].map(bytes);
  if (figures.includes(null)) return null;
  const [totalBytes, availableBytes, swapTotalBytes, swapFreeBytes] = figures as number[];
  return { totalBytes, availableBytes, swapTotalBytes, swapFreeBytes };
}

/** What each run uses as `seams` read the slice, the largest first; none when it cannot be read. */
async function readRuns(seams: MemorySeams): Promise<RunMemory[]> {
  const dir = await seams.sliceDir().catch(() => null);
  if (dir === null) return [];
  const names = await seams.list(dir).catch(() => []);
  const scopes = await Promise.all(names.map((name) => readScope(seams, dir, name)));
  return summed(scopes.filter((scope) => scope !== null));
}

/** What the scope `name` of the slice at `dir` uses, read through `seams`, or null for an entry that is no run's scope or that ended before it was read. */
async function readScope(seams: MemorySeams, dir: string, name: string): Promise<RunMemory | null> {
  const unit = RUN_SCOPE.exec(name)?.[1];
  if (unit === undefined) return null;
  const text = await seams.read(join(dir, name, "memory.current")).catch(() => "");
  return /^\d+\s*$/.test(text) ? { unit, bytes: Number(text) } : null;
}

/** Each run of `scopes` once, over all its scopes, the largest first. PURE. */
function summed(scopes: readonly RunMemory[]): RunMemory[] {
  const runs = new Map<string, number>();
  for (const { unit, bytes } of scopes) runs.set(unit, (runs.get(unit) ?? 0) + bytes);
  return [...runs].map(([unit, bytes]) => ({ unit, bytes })).sort((a, b) => b.bytes - a.bytes);
}

/** The machine's own reads, or the files `env` names in their place. */
export function liveMemorySeams(env: NodeJS.ProcessEnv = process.env): MemorySeams {
  const named = env[RUNS_CGROUP_ENV];
  return {
    meminfo: () => readFile(env[MEMINFO_ENV] || MEMINFO_PATH, "utf8"),
    sliceDir: named === undefined ? sliceDirFromSystemd : async () => named,
    list: (path) => readdir(path),
    read: (path) => readFile(path, "utf8"),
  };
}

/** The runs' cgroup directory once systemd has named it: it keeps its place for as long as the process reading it lives. */
let namedSliceDir: string | null = null;

/** The directory of the runs' slice as systemd names it, or null while the slice holds nothing. */
async function sliceDirFromSystemd(): Promise<string | null> {
  if (namedSliceDir !== null) return namedSliceDir;
  const group = await new Promise<string>((done, failed) => {
    execFile("systemctl", ["--user", "show", "--property=ControlGroup", "--value", RUNS_SLICE], { timeout: SYSTEMCTL_MS }, (err, stdout) => {
      if (err === null) done(stdout.trim());
      else failed(err);
    });
  });
  namedSliceDir = group === "" ? null : join(CGROUP_ROOT, group);
  return namedSliceDir;
}
