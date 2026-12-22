// @ts-check
/** The machine's own reads and calls for a run's scope (HEY-141): `busctl` and `/proc` */
import { execFile } from "node:child_process";
import { readdirSync, readFileSync, readlinkSync, statSync, writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { attempt } from "../../lib/attempt.ts";
import { liveUnitSeams } from "../ticket-process/machine.ts";
import type { ProcInfo, ProcessSeams } from "./end-left-processes.ts";
import type { ScopeSeams, SliceScope } from "./scope.ts";

/** The longest one `busctl` call is waited for. */
const BUSCTL_MS = 10_000;

/** The cgroup file system's root, where a scope's `cgroup.procs` lists its processes. */
const CGROUP_ROOT = "/sys/fs/cgroup";

/** `busctl` with `args`, run without holding the loop; rejects with the first line it said. */
const busctl = (args: readonly string[]): Promise<void> => new Promise((done, failed) => {
  execFile("busctl", [...args], { timeout: BUSCTL_MS }, (err, _stdout, stderr) => {
    if (err === null) done();
    else failed(new Error(stderr.trim().split("\n")[0] || err.message));
  });
});

/** The user manager's own text for every `agent-org-run-*` scope: its name and cgroup, one block each. Rejects with the first line it said. */
const showScopes = (): Promise<string> => new Promise((done, failed) => {
  execFile("systemctl", ["--user", "show", "--property=Id,ControlGroup", "agent-org-run-*.scope"], { timeout: BUSCTL_MS }, (err, stdout, stderr) => {
    if (err === null) done(stdout);
    else failed(new Error(stderr.trim().split("\n")[0] || err.message));
  });
});

export function liveScopeSeams(): ScopeSeams {
  return { busctl, read: (path) => readFileSync(path, "utf8"), list: (path) => readdirSync(path), write: (path, text) => writeFileSync(path, text), wait: (ms) => wait(ms), scopes: async () => scopesOf(await showScopes()), processes: liveUnitSeams() };
}

/** The variable herdr sets in every pane, which what runs there inherits: the herdr session the pane is in. */
const SESSION_ENTRY = "HERDR_SESSION=";

/** A file's text; throws when it cannot be read. */
type ReadText = (path: string) => string;

const readText: ReadText = (path) => readFileSync(path, "utf8");

/** The run scopes that the manager's `shown` text lists, with what each one's processes show, read through `read`. PURE but for those reads. */
export function scopesOf(shown: string, read: ReadText = readText): SliceScope[] {
  return shown.split("\n\n").flatMap((block) => {
    const name = /^Id=(.+)$/m.exec(block)?.[1];
    const group = /^ControlGroup=(.*)$/m.exec(block)?.[1];
    return name === undefined || group === undefined ? [] : [scopeOf(name, group, read)];
  });
}

/** The scope `name` of the cgroup `group` as `read` shows it: none of its processes for a list that cannot be read, and nothing of a process whose file cannot be. */
function scopeOf(name: string, group: string, read: ReadText): SliceScope {
  const pids = (orNull(() => read(`${CGROUP_ROOT}${group}/cgroup.procs`)) ?? "").split("\n").filter(Boolean);
  const sessions = new Set(pids.flatMap((pid) => sessionsIn(orNull(() => read(`/proc/${pid}/environ`)) ?? "")));
  const commands = pids.flatMap((pid) => orNull(() => read(`/proc/${pid}/comm`).trim()) ?? []);
  return { name, processes: pids.length, sessions: [...sessions], commands };
}

/** The herdr sessions the environment text `environ` names. No other variable of it is kept. PURE. */
const sessionsIn = (environ: string): string[] => environ.split("\0").filter((entry) => entry.startsWith(SESSION_ENTRY)).map((entry) => entry.slice(SESSION_ENTRY.length));

/** Clock ticks a second, as `/proc/<pid>/stat` counts a start time in. Linux's USER_HZ is 100 on every platform it runs on. */
const CLOCK_TICKS = 100;

/**
 * The machine's processes for the pass that ends what a finished run left (HEY-246): the board user's own, read from `/proc`. Where there is no `/proc` (macOS) it lists none, so the pass does nothing.
 * @returns the reads and signals of the pass
 */
export function liveProcessSeams(): ProcessSeams {
  return {
    list: async () => listProcesses(),
    signal: (pid, signal) => void attempt(() => process.kill(pid, signal)),
    startOf: async (pid) => statOf(pid)?.started ?? null,
    later: (ms, run) => void setTimeout(() => void run().catch(() => {}), ms).unref(),
    ownPid: process.pid,
  };
}

/** The board user's processes now; none when `/proc` cannot be listed. A process that ends while it is read is left out. */
function listProcesses(): ProcInfo[] {
  const boot = orNull(() => Number(/^btime (\d+)$/m.exec(readFileSync("/proc/stat", "utf8"))![1]) * 1000);
  const pids = orNull(() => readdirSync("/proc").filter((entry) => /^\d+$/.test(entry)).map(Number));
  if (boot === null || pids === null || typeof process.getuid !== "function") return [];
  const own = process.getuid();
  return pids.flatMap((pid) => orNull(() => procInfo(pid, { own, boot })) ?? []);
}

/** The fields of `/proc/<pid>/stat` of `pid` that the pass reads, or null when it ended or cannot be read. The fields are counted from the last closing parenthesis, since a name may hold one. */
function statOf(pid: number): Readonly<{ comm: string; ppid: number; tty: number; started: number }> | null {
  const text = orNull(() => readFileSync(`/proc/${pid}/stat`, "utf8"));
  if (text === null) return null;
  const fields = text.slice(text.lastIndexOf(")") + 1).trim().split(/\s+/);
  const [ppid, tty, started] = [fields[1], fields[4], fields[19]].map(Number);
  return [ppid, tty, started].some((value) => !Number.isInteger(value)) ? null : { comm: text.slice(text.indexOf("(") + 1, text.lastIndexOf(")")), ppid: ppid!, tty: tty!, started: started! };
}

/** The process `pid` if it is the `own` user's, with what the pass reads of it, its start time reckoned from the `boot` time; null for another user's, or one that ended. */
function procInfo(pid: number, { own, boot }: Readonly<{ own: number; boot: number }>): ProcInfo | null {
  const stat = statOf(pid);
  if (stat === null || statSync(`/proc/${pid}`).uid !== own) return null;
  const orphan = stat.ppid === 1 || statOf(stat.ppid)?.comm === "systemd";
  return { pid, ppid: stat.ppid, started: stat.started, startedMs: boot + (stat.started / CLOCK_TICKS) * 1000, tty: stat.tty !== 0, cwd: orNull(() => readlinkSync(`/proc/${pid}/cwd`)), orphan, group: groupOf(pid) };
}

/** The name of the cgroup `pid` is in, the last part of its path; empty when it cannot be read. */
function groupOf(pid: number): string {
  const path = orNull(() => /^0::(.*)$/m.exec(readFileSync(`/proc/${pid}/cgroup`, "utf8"))?.[1]) ?? "";
  return path.slice(path.lastIndexOf("/") + 1);
}

/** What `read` gives, or null when it throws: a file that is not there, or a process that ended while it was read. */
function orNull<T>(read: () => T): T | null {
  const attempted = attempt(read);
  return attempted.ok ? attempted.value : null;
}
