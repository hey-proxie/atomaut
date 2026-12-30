// @ts-check
/**
 * The host's pid of a sandboxed command (HEY-610). A reviewer's `codex sandbox` has a pid namespace of its own, so `budget run` sends a number, such as 21, that is another process on the host. Its client sends the namespace
 * beside it, and the process is the one of that namespace whose last `NSpid` is that number.
 *
 * A PAIR THAT CANNOT BE FOUND IS GIVEN A PID NO PROCESS HAS (from {@link UNSEEN_PID}), one for each pair, so its lease is tied to no run, read from no process and swept by no pid: it ends with its connection.
 */
import { readdir, readFile, readlink } from "node:fs/promises";

import { attemptAsync } from "../../../lib/attempt.ts";
import type { HostPidOf, PidReads, Read } from "./sandbox-pid.types.ts";

/** Far above the kernel's largest pid (2^22). */
export const UNSEEN_PID = 2 ** 32;

export const isUnseenPid = (pid: number): boolean => pid >= UNSEEN_PID;

/** A lookup over `reads`, which keeps the pid it made up for each pair it could not find. It never rejects. */
export function sandboxPids(reads: PidReads = livePidReads): HostPidOf {
  const unseen = new Map<string, number>();
  return async (pid, namespace) => {
    const own = await reads.namespace("self");
    if (own === null || own === namespace) return pid;
    return (await foundPid(reads, pid, namespace)) ?? madeUp(unseen, `${namespace} ${pid}`);
  };
}

/** The host's pid of the process that `namespace` knows as `pid`, as `reads` show it, or null. */
async function foundPid(reads: PidReads, pid: number, namespace: string): Promise<number | null> {
  const pids = await reads.pids();
  for (const each of pids) {
    if ((await reads.namespace(each)) === namespace && innermostPid(await reads.status(each)) === pid) return each;
  }
  return null;
}

/** The pid made up for the pair `key`, kept in `unseen`. */
function madeUp(unseen: Map<string, number>, key: string): number {
  const made = unseen.get(key) ?? UNSEEN_PID + unseen.size;
  unseen.set(key, made);
  return made;
}

/** The pid a process has in its own namespace, by its `status` text, or null. PURE. */
export function innermostPid(status: string): number | null {
  const last = /^NSpid:(.*)$/m.exec(status)?.[1].trim().split(/\s+/).at(-1);
  return last === undefined ? null : Number(last);
}

/** What `read` answers, or `otherwise` when it cannot. */
export async function readOr<T>(read: Read<T>, otherwise: T): Promise<T> {
  const done = await attemptAsync(read);
  return done.ok ? done.value : otherwise;
}

/** The entries of `/proc` in `names` that are processes. PURE. */
const processIds = (names: readonly string[]): number[] => names.filter((name) => /^\d+$/.test(name)).map(Number);

/** This machine's reads. */
export const livePidReads: PidReads = {
  namespace: (pid) => readOr<string | null>(() => readlink(`/proc/${pid}/ns/pid`), null),
  pids: () => readOr<number[]>(async () => processIds(await readdir("/proc")), []),
  status: (pid) => readOr(() => readFile(`/proc/${pid}/status`, "utf8"), ""),
};
