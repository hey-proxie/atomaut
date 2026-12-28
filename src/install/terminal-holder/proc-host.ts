/**
 * The terminal port's holder, read from `/proc` and signalled (HEY-296): the real `PortHost` of `holder.ts`.
 * @module
 */
import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import { dirname, join } from "node:path";

import { cgroupPath } from "../herdr/herdr-place.ts";
import { SAME_AS_UNIT } from "./holder.ts";
import type { Listener, PortHost, ProcessFacts } from "./index.types.ts";
import type { Socket } from "./proc-host.types.ts";

/** A listening socket in `/proc/net/tcp` and `tcp6`. */
const LISTEN = "0A";

/** The local addresses that keep a server off 127.0.0.1, as `/proc/net` writes them on a little-endian machine: itself and every address, over IPv4 and IPv6. */
const BLOCKS_LOOPBACK: ReadonlySet<string> = new Set(["0100007F", "00000000", "00000000000000000000000000000000", "0000000000000000FFFF00000100007F", "0000000000000000FFFF000000000000"]);

/** The columns of a `/proc/net/tcp` line that are read. */
const LOCAL_COLUMN = 1;
const STATE_COLUMN = 3;
const UID_COLUMN = 7;
const INODE_COLUMN = 9;
/** Where `ppid` (field 4) and `starttime` (field 22) of `/proc/<pid>/stat` are among the fields after the command's `)`, which start at field 3. */
const PPID_AFTER_COMMAND = 1;
const START_TIME_AFTER_COMMAND = 19;

/**
 * The host that reads `proc`, signals through `process.kill`, waits by blocking the thread and says its lines on stderr.
 * @param proc the `/proc` folder, a test's own
 */
export function procPortHost(proc = "/proc"): PortHost {
  return {
    listeners: (port) => listenersOn(proc, port),
    process: (pid) => factsOf(join(proc, String(pid))),
    signal: signalProcess,
    pause: (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); },
    say: (line) => console.error(`atomaut: ${line}`),
  };
}

/** Sends `signal` to `pid`. A process that ended since it was read has nothing left to signal. */
function signalProcess(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

/** Who listens where a server on 127.0.0.1:`port` would, or null when `proc` cannot say. A kernel without IPv6 has no `tcp6`. */
function listenersOn(proc: string, port: number): readonly Listener[] | null {
  const overIpv4 = textOf(join(proc, "net", "tcp"));
  if (overIpv4 === null) return null;
  const sockets = [overIpv4, textOf(join(proc, "net", "tcp6")) ?? ""].flatMap((table) => listeningSockets(table, port));
  return sockets.length === 0 ? [] : holdersOf(sockets, socketHolders(proc));
}

/** One listener for each owner and process among `sockets`, the process of each as `holders` names it. */
function holdersOf(sockets: readonly Socket[], holders: ReadonlyMap<string, number>): readonly Listener[] {
  const listeners = sockets.map(({ uid, inode }) => ({ uid, pid: holders.get(`socket:[${inode}]`) ?? null }));
  return new Map(listeners.map((listener) => [`${listener.uid}:${listener.pid}`, listener])).values().toArray();
}

function textOf(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function listeningSockets(table: string, port: number): Socket[] {
  return table.split("\n").flatMap((line) => {
    const columns = line.trim().split(/\s+/);
    const [address = "", hexPort = ""] = (columns[LOCAL_COLUMN] ?? "").split(":", 2);
    const isOnPort = columns[STATE_COLUMN] === LISTEN && Number.parseInt(hexPort, 16) === port && BLOCKS_LOOPBACK.has(address);
    return isOnPort ? { uid: Number(columns[UID_COLUMN]), inode: columns[INODE_COLUMN] ?? "" } : [];
  });
}

/**
 * Which process of `proc` holds each socket this user may look at. Of a parent and a child that share one, the child is named (the higher pid), and `holder.ts` then judges its parent with it.
 * @param proc the `/proc` folder
 */
function socketHolders(proc: string): ReadonlyMap<string, number> {
  const pids = entriesOf(proc).filter((entry) => /^\d+$/.test(entry)).map(Number).toSorted((a, b) => a - b);
  return new Map(pids.flatMap((pid) => openFiles(join(proc, String(pid), "fd")).map((target) => [target, pid] as const)));
}

/** What each descriptor in `folder` points at. */
function openFiles(folder: string): readonly string[] {
  return entriesOf(folder).flatMap((fd) => linkOf(join(folder, fd)) ?? []);
}

function entriesOf(path: string): readonly string[] {
  try {
    return readdirSync(path);
  } catch {
    return [];
  }
}

function linkOf(path: string): string | null {
  try {
    return readlinkSync(path);
  } catch {
    return null;
  }
}

/** The facts of the process whose `/proc` folder is `folder`, or null when it is gone or only waits to be reaped. */
function factsOf(folder: string): ProcessFacts | null {
  const stat = textOf(join(folder, "stat"));
  const uid = /^Uid:\s+(\d+)/m.exec(textOf(join(folder, "status")) ?? "")?.[1];
  if (stat === null || uid === undefined) return null;
  const fields = stat.slice(stat.lastIndexOf(")") + 1).trim().split(" ");
  if (fields[0] === "Z") return null;
  return { uid: Number(uid), ppid: Number(fields[PPID_AFTER_COMMAND]), startTime: fields[START_TIME_AFTER_COMMAND] ?? "", ...whereAndHow(folder) };
}

/** The cgroup, environment and program folder of the process whose `/proc` folder is `folder`. */
function whereAndHow(folder: string): Pick<ProcessFacts, "cgroup" | "environment" | "folder"> {
  const cgroup = textOf(join(folder, "cgroup"));
  const program = linkOf(join(folder, "exe"));
  return { cgroup: cgroup === null ? null : cgroupPath(cgroup), environment: environmentOf(textOf(join(folder, "environ"))), folder: program === null ? null : dirname(program) };
}

/** The `SAME_AS_UNIT` variables of the `text` of an `environ` file; every other one is dropped here, so none can be printed. */
function environmentOf(text: string | null): ProcessFacts["environment"] {
  if (text === null) return null;
  const wanted: readonly string[] = SAME_AS_UNIT;
  const pairs = text.split("\0").map((entry) => [entry.slice(0, entry.indexOf("=")), entry.slice(entry.indexOf("=") + 1)] as const);
  return Object.fromEntries(pairs.filter(([name]) => wanted.includes(name)));
}
