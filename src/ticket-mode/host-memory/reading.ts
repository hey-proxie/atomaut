// @ts-check
/**
 * Where the host's memory is read and where the runs' scopes are (HEY-141): `/proc/meminfo`, and the runs' slice's cgroup. A leaf: the host's sample (`host-pressure/sample.ts`) reads through it.
 */
import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { RUNS_SLICE } from "../../install/service/service-memory.ts";
import { MEMINFO_ENV, MEMINFO_PATH } from "../../host/spawn-memory-floor.ts";

/** A test may name the runs' cgroup directory here, which lets it read one without a slice. The host never sets it. */
export const RUNS_CGROUP_ENV = "ATOMAUT_RUNS_CGROUP";

const CGROUP_ROOT = "/sys/fs/cgroup";
const SYSTEMCTL_MS = 5_000;
const BYTES_PER_KB = 1024;

/** The host's memory and swap, in bytes. */
export type HostMemory = Readonly<{ totalBytes: number; availableBytes: number; swapTotalBytes: number; swapFreeBytes: number }>;

/** What a reading reads through. `sliceDir` is null when the runs' slice has no directory. */
export type MemorySeams = Readonly<{
  meminfo: () => Promise<string>;
  sliceDir: () => Promise<string | null>;
  list: (path: string) => Promise<readonly string[]>;
  read: (path: string) => Promise<string>;
}>;

/** A run's scope, or a heavy command's: the unit is what comes before the first `-` after `agent-org-run-`, which a run's id cannot hold. */
export const RUN_SCOPE = /^(agent-org-run-[^-]+)-.*\.scope$/;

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
