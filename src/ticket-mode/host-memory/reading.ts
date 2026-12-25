// @ts-check
/**
 * Where the host's memory is read and where the runs' scopes are (HEY-141): `/proc/meminfo`, and the runs' slice's cgroup. A leaf: the host's sample (`host-pressure/sample.ts`) reads through it.
 */
import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { RUNS_SLICE } from "../../install/service/service-memory.ts";
import { MEMINFO_ENV, MEMINFO_PATH } from "../../host/spawn-memory-floor.ts";
import type { HostMemory, MemorySeams } from "./reading.types.ts";

/** A test may name the runs' cgroup directory here, which lets it read one without a slice. The host never sets it. */
export const RUNS_CGROUP_ENV = "ATOMAUT_RUNS_CGROUP";

const CGROUP_ROOT = "/sys/fs/cgroup";
const SYSTEMCTL_MS = 5_000;
const BYTES_PER_KB = 1024;

/** A run's scope, or a heavy command's: the unit is what comes before the first `-` after `agent-org-run-`, which a run's id cannot hold. */
export const RUN_SCOPE = /^(agent-org-run-[^-]+)-.*\.scope$/;

/** The host's figures from `text`, that of `/proc/meminfo`, or null when a line it needs is not there. PURE. */
export function parseMeminfo(text: string): HostMemory | null {
  const bytes = (name: string): number | null => {
    const kb = new RegExp(String.raw`^${name}:\s+(\d+)\s+kB\s*$`, "m").exec(text)?.[1];
    return kb === undefined ? null : Number(kb) * BYTES_PER_KB;
  };
  const figures = ["MemTotal", "MemAvailable", "SwapTotal", "SwapFree"].map(bytes);
  if (figures.includes(null)) return null;
  const [totalBytes, availableBytes, swapTotalBytes, swapFreeBytes] = figures as number[];
  return { totalBytes, availableBytes, swapTotalBytes, swapFreeBytes };
}

/**
 * The machine's own reads, or the files `environment` names in their place.
 * @param environment the process environment, which may name the files to read in the machine's place
 */
export function liveMemorySeams(environment: NodeJS.ProcessEnv = process.env): MemorySeams {
  const named = environment[RUNS_CGROUP_ENV];
  return {
    meminfo: () => readFile(environment[MEMINFO_ENV] || MEMINFO_PATH, "utf8"),
    sliceDir: named === undefined ? sliceDirectoryFromSystemd : async () => named,
    list: (path) => readdir(path),
    read: (path) => readFile(path, "utf8"),
  };
}

/** The runs' cgroup directory once systemd has named it: it keeps its place for as long as the process reading it lives. */
let namedSliceDirectory: string | null = null;

/** The directory of the runs' slice as systemd names it, or null while the slice holds nothing. */
async function sliceDirectoryFromSystemd(): Promise<string | null> {
  if (namedSliceDirectory !== null) return namedSliceDirectory;
  const group = await new Promise<string>((done, failed) => {
    execFile("systemctl", ["--user", "show", "--property=ControlGroup", "--value", RUNS_SLICE], { timeout: SYSTEMCTL_MS }, (error, stdout) => {
      if (error === null) done(stdout.trim());
      else failed(error);
    });
  });
  // eslint-disable-next-line unicorn/no-top-level-assignment-in-function -- systemd's answer is kept for the life of the process, as the declaration above says
  namedSliceDirectory = group === "" ? null : join(CGROUP_ROOT, group);
  return namedSliceDirectory;
}
