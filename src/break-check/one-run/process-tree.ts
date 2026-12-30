/** A process and everything under it: what it takes, and how it is killed. Read from `/proc`, and from `ps` where there is none. */
import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";

import { attemptAsync } from "../../lib/attempt.ts";
import type { HostProcess } from "../index/limited-run.types.ts";

const KILOBYTE = 1024;
const MOST_LISTING = 16 * KILOBYTE * KILOBYTE;

/** The resident memory of the process `pid` and everything under it. */
export async function treeBytes(pid: number): Promise<number> {
  const tree = treeOf(await processList(), pid);
  return tree.reduce((sum, each) => sum + each.bytes, 0);
}

/** Kill the process group of `pid` and whatever under it left that group. */
export async function killTree(pid: number): Promise<void> {
  const tree = treeOf(await processList(), pid);
  killIfRunning(-pid);
  for (const each of tree) killIfRunning(each.pid);
}

/** Kill the process `pid`, or the group of a negative one, when it is still there. */
export function killIfRunning(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

/** `root` and every process under it, among `all`. */
function treeOf(all: readonly HostProcess[], root: number): HostProcess[] {
  const under = all.filter((each) => each.parent === root).flatMap((each) => treeOf(all, each.pid));
  return [...all.filter((each) => each.pid === root), ...under];
}

async function processList(): Promise<HostProcess[]> {
  if (process.platform !== "linux") return listedByPs();
  const names = await readdir("/proc");
  const read = await Promise.all(names.filter((name) => /^\d+$/.test(name)).map(procProcess));
  return read.filter((each) => each !== null);
}

/** The process of the `/proc` directory `name`, or null for one that has gone. */
async function procProcess(name: string): Promise<HostProcess | null> {
  const status = await attemptAsync(() => readFile(`/proc/${name}/status`, "utf8"));
  if (!status.ok) return null;
  const figure = (field: string): number => Number(new RegExp(String.raw`^${field}:\s+(\d+)`, "m").exec(status.value)?.[1] ?? 0);
  return { pid: Number(name), parent: figure("PPid"), bytes: figure("VmRSS") * KILOBYTE };
}

const listedByPs = (): Promise<HostProcess[]> => new Promise((done) => {
  execFile("ps", ["-A", "-o", "pid=,ppid=,rss="], { maxBuffer: MOST_LISTING }, (error, stdout) => {
    done(error === null ? stdout.split("\n").filter((line) => line.trim() !== "").map(listedProcess) : []);
  });
});

function listedProcess(line: string): HostProcess {
  const [pid, parent, kilobytes] = line.trim().split(/\s+/).map(Number);
  return { pid: pid, parent: parent, bytes: kilobytes * KILOBYTE };
}
