/** A made-up `/proc` and cgroup tree, for the tests of a lease's process tree. */
import type { ProcSeams } from "../host-readings/run-processes.types.ts";
import type { MadeCgroup, MadeFiles, MadeHost, MadeProcess } from "./lease-trees.test.types.ts";

const ROOT = "/sys/fs/cgroup";

/** Where `utime`, the 14th field of a `stat` line, is among those after the parent. */
const USER_TICKS_FIELD = 9;

const failure = (code: string): Error => Object.assign(new Error(`${code} (made up)`), { code });

/** The `stat` line of the process `pid`, whose parent is `ppid`, with `ticks` of CPU. */
const statOf = (pid: number, ppid: number, ticks: number): string => `${pid} (made) S ${ppid} ${Array.from({ length: 30 }, (_, field) => (field === USER_TICKS_FIELD ? ticks : 0)).join(" ")}`;

/** A host with no process and no cgroup yet. */
export function madeHost(): MadeHost {
  const files: MadeFiles = { processes: new Map(), cgroups: new Map(), failures: new Map() };
  const { processes, cgroups, failures } = files;
  return {
    procs: procsOf(files),
    process: (pid, made) => addProcess(files, pid, made),
    cgroup: (path, made) => void cgroups.set(path, made),
    end: (pid) => void processes.delete(pid),
    remove: (path) => void cgroups.delete(path),
    ...failing(failures),
  };
}

/** Makes a path of the `failures` fail, and mends it. */
function failing(failures: Map<string, string>): Pick<MadeHost, "fail" | "mend"> {
  return { fail: (path, code) => void failures.set(path, code), mend: (path) => void failures.delete(path) };
}

/** Put the process `pid`, as `made`, among the `processes`, with its cgroup among the `cgroups` when that is not there yet. */
function addProcess({ processes, cgroups }: MadeFiles, pid: number, made: MadeProcess): void {
  processes.set(pid, made);
  if (!cgroups.has(made.cgroup)) cgroups.set(made.cgroup, {});
}

/** The reads of the made-up `files`. */
function procsOf(files: MadeFiles): ProcSeams {
  return {
    procRoot: "/proc",
    children: async (directory) => listed(files, directory),
    read: async (path) => textOf(files, path),
  };
}

/** The directories of `directory` in `files`. */
function listed(files: MadeFiles, directory: string): string[] {
  checked(files, directory);
  if (directory === "/proc") return files.processes.entries().filter(([, made]) => made.isListed !== false).map(([pid]) => String(pid)).toArray();
  const at = `${directory.slice(ROOT.length)}/`;
  return files.cgroups.keys().filter((path) => path.startsWith(at) && !path.slice(at.length).includes("/")).map((path) => path.slice(at.length)).toArray();
}

/** Throw what the `failures` say `path` fails with. */
function checked({ failures }: MadeFiles, path: string): void {
  const code = failures.get(path);
  if (code !== undefined) throw failure(code);
}

/** The text of `path` in `files`. */
function textOf(files: MadeFiles, path: string): string {
  checked(files, path);
  const text = path.startsWith(ROOT) ? cgroupFile(files, path.slice(ROOT.length)) : processFile(files, path);
  if (text === undefined) throw failure("ENOENT");
  return text;
}

/** The text of the `/proc` file `path` of the `processes`. */
function processFile({ processes }: MadeFiles, path: string): string | undefined {
  const pid = Number(path.split("/", 3)[2]);
  const made = processes.get(pid);
  if (made === undefined) return undefined;
  const texts: Record<string, string> = { stat: statOf(pid, made.ppid, made.ticks ?? 0), cgroup: `0::${made.cgroup}\n`, status: `RssAnon:\t${made.anon / 1024} kB\nVmSwap:\t${(made.swap ?? 0) / 1024} kB\n` };
  return texts[path.slice(path.lastIndexOf("/") + 1)];
}

/** The text of the cgroup file `path`, under the root, of the `cgroups` the `processes` are in. */
function cgroupFile({ processes, cgroups }: MadeFiles, path: string): string | undefined {
  const at = path.slice(0, path.lastIndexOf("/"));
  const made = cgroups.get(at);
  if (made === undefined) return undefined;
  const file = path.slice(at.length + 1);
  if (file === "cgroup.procs") return processes.entries().filter(([, each]) => each.cgroup === at).map(([pid]) => `${pid}\n`).toArray().join("");
  return memoryFile(made, file);
}

/** The text of the memory or CPU `file` of a cgroup of `current`, `inactiveFile`, `swap` and `usec`; none with no `current`, as with no memory controller. */
function memoryFile({ current, inactiveFile = 0, swap = 0, usec = 0 }: MadeCgroup, file: string): string | undefined {
  if (current === undefined) return undefined;
  const texts: Record<string, string> = { "memory.current": `${current}\n`, "memory.stat": `inactive_file ${inactiveFile}\n`, "memory.swap.current": `${swap}\n`, ...(usec !== "unfigured" && { "cpu.stat": `usage_usec ${usec}\n` }) };
  return texts[file];
}
