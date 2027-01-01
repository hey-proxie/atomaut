// @ts-check
/** The machine's own reads and calls for a run's scope (HEY-141): `busctl` and `/proc` */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdirSync, readFileSync, readlinkSync, statSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";

import { attempt } from "../../lib/attempt.ts";
import { realExecAsync } from "../../plugins/programs/real-seams.ts";
import { liveUnitSeams } from "../ticket-process/machine.ts";
import type { Keeper } from "./bare-scope.types.ts";
import { AGENT_GROUP, COMMANDS_GROUP, unitNameOfCgroup } from "./commands-limit.ts";
import type { ProcessSeams, ProcInfo } from "./end-left-processes.types.ts";
import type { AskManager, ListingBasis, ProcStat, ReadText, ReadValue } from "./live.types.ts";
import type { ScopeSeams, SliceScope } from "./scope.types.ts";

/** The longest one `busctl` call is waited for. */
const BUSCTL_MS = 10_000;

/** The cgroup file system's root, where a scope's `cgroup.procs` lists its processes. */
const CGROUP_ROOT = "/sys/fs/cgroup";

/** `busctl` with `commandArguments`, run without holding the loop; rejects with the first line it said. */
const busctl = async (commandArguments: readonly string[]): Promise<void> => void (await managerCall("busctl", commandArguments));

/** The user manager's own text for every `agent-org-run-*` scope: its name, cgroup and how it ended, one block each. Rejects with the first line it said. */
const showScopes = (): Promise<string> => systemctl(["show", "--property=Id,ControlGroup,ActiveState,Result,MemoryPeak,MemoryMax", "agent-org-run-*.scope"]);

/** The user manager's `systemctl` with `commandArguments`; answers its stdout, and rejects with the first line it said. */
const systemctl = (commandArguments: readonly string[]): Promise<string> => managerCall("systemctl", ["--user", ...commandArguments]);

/** `program` with `commandArguments`, started on the program thread, since starting it from the board's thread held that for over a second (HEY-660); answers its stdout, and rejects with the first line it said. */
async function managerCall(program: "busctl" | "systemctl", commandArguments: readonly string[]): Promise<string> {
  const { status, stdout, stderr, spawnError } = await realExecAsync(program, commandArguments, { timeoutMs: BUSCTL_MS, countedByCaller: true });
  if (status !== 0) throw new Error(stderr.trim().split("\n", 1)[0] || spawnError || `${program} failed with exit code ${status}`);
  return stdout;
}

const resetFailed = async (unit: string): Promise<void> => void (await systemctl(["reset-failed", unit]));

export function liveScopeSeams(): ScopeSeams {
  return { resetFailed, busctl, isLoaded: isUnitLoaded, read: (path) => readFileSync(path, "utf8"), list: (path) => readdirSync(path), write: (path, text) => writeFileSync(path, text), makeGroup, startKeeper, wait: (ms) => wait(ms), scopes: async () => scopesOf(await showScopes()), processes: liveUnitSeams() };
}

/** Start the keeper of a bare scope, in a process group of its own so that it outlives the board, with no variable but the herdr `session`, which says whose scope it is. */
async function startKeeper(session: string): Promise<Keeper> {
  const keeper = spawn("sleep", ["infinity"], { detached: true, stdio: "ignore", cwd: "/", env: { PATH: process.env.PATH, HERDR_SESSION: session } });
  await once(keeper, "spawn");
  keeper.unref();
  return { pid: keeper.pid as number, end: () => void keeper.kill("SIGKILL") };
}

/** Make the control group at `path`. Not recursive: a scope that is gone must not be made again as a bare control group. */
async function makeGroup(path: string): Promise<void> {
  try {
    await mkdir(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}

/** Whether the user manager, asked through `ask`, still has the unit `unit` loaded; rejects when it cannot be asked. */
export async function isUnitLoaded(unit: string, ask: AskManager = systemctl): Promise<boolean> {
  const shown = await ask(["show", "--property=LoadState", unit]);
  return shown.trim() !== "LoadState=not-found";
}

/** The variable herdr sets in every pane, which what runs there inherits: the herdr session the pane is in. */
const SESSION_ENTRY = "HERDR_SESSION=";

const readText: ReadText = (path) => readFileSync(path, "utf8");

/** The run scopes that the manager's `shown` text lists, with what each one's processes show, read through `read`. PURE but for those reads. */
export function scopesOf(shown: string, read: ReadText = readText): SliceScope[] {
  return shown.split("\n\n").flatMap((block) => {
    const name = /^Id=(.+)$/m.exec(block)?.[1];
    const group = /^ControlGroup=(.*)$/m.exec(block)?.[1];
    return name === undefined || group === undefined ? [] : [Object.assign(scopeOf(name, group, read), failureOf(block))];
  });
}

/** How the scope of the manager's `block` ended, when it ended failed. PURE. */
function failureOf(block: string): Pick<SliceScope, "failed"> {
  const shown = (property: string): string => new RegExp(`^${property}=(.*)$`, "m").exec(block)?.[1] ?? "";
  return shown("ActiveState") === "failed" ? { failed: { result: shown("Result"), peakBytes: Number(shown("MemoryPeak")), capBytes: Number(shown("MemoryMax")) } } : {};
}

/** The scope `name` of the cgroup `group` as `read` shows it: none of its processes for a list that cannot be read, and nothing of a process whose file cannot be. */
function scopeOf(name: string, group: string, read: ReadText): SliceScope {
  const pids = group === "" ? [] : pidsIn(`${CGROUP_ROOT}${group}`, read);
  const sessions = new Set(pids.flatMap((pid) => sessionsIn(orNull(() => read(`/proc/${pid}/environ`)) ?? "")));
  const commands = pids.flatMap((pid) => orNull(() => read(`/proc/${pid}/comm`).trim()) ?? []);
  return { name, processes: pids.length, sessions: [...sessions], commands };
}

/** The pids in the scope at `directory` and in its groups, each list read through `read`; one that cannot be read, as of a group that is not there, adds none. */
const pidsIn = (directory: string, read: ReadText): string[] => [directory, `${directory}/${AGENT_GROUP}`, `${directory}/${COMMANDS_GROUP}`].flatMap((at) => (orNull(() => read(`${at}/cgroup.procs`)) ?? "").split("\n").filter(Boolean));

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
  const boot = orNull(bootTime);
  const pids = orNull(() => readdirSync("/proc").filter((entry) => /^\d+$/.test(entry)).map(Number));
  if (boot === null || pids === null || typeof process.getuid !== "function") return [];
  const own = process.getuid();
  return pids.flatMap((pid) => orNull(() => procInfo(pid, { own, boot })) ?? []);
}

/** When the machine started, in ms, or null when `/proc/stat` does not say. Throws when it cannot be read. */
function bootTime(): number | null {
  const line = /^btime (\d+)$/m.exec(readFileSync("/proc/stat", "utf8"));
  return line === null ? null : Number(line[1]) * 1000;
}

/** The fields of `/proc/<pid>/stat` of `pid` that the pass reads, or null when it ended or cannot be read. The fields are counted from the last closing parenthesis, since a name may hold one. */
function statOf(pid: number): ProcStat | null {
  const text = orNull(() => readFileSync(`/proc/${pid}/stat`, "utf8"));
  if (text === null) return null;
  const fields = text.slice(text.lastIndexOf(")") + 1).trim().split(/\s+/);
  const [ppid, tty, started] = [fields[1], fields[4], fields[19]].map(Number);
  return [ppid, tty, started].some((value) => !Number.isSafeInteger(value)) ? null : { comm: text.slice(text.indexOf("(") + 1, text.lastIndexOf(")")), ppid: ppid, tty: tty, started: started };
}

/** The process `pid` if it is the `own` user's, with what the pass reads of it, its start time reckoned from the `boot` time; null for another user's, or one that ended. */
function procInfo(pid: number, { own, boot }: ListingBasis): ProcInfo | null {
  const stat = statOf(pid);
  if (stat === null || statSync(`/proc/${pid}`).uid !== own) return null;
  const isOrphan = stat.ppid === 1 || statOf(stat.ppid)?.comm === "systemd";
  return { pid, ppid: stat.ppid, started: stat.started, startedMs: boot + (stat.started / CLOCK_TICKS) * 1000, tty: stat.tty !== 0, cwd: orNull(() => readlinkSync(`/proc/${pid}/cwd`)), orphan: isOrphan, group: groupOf(pid) };
}

/** The name of the unit of the cgroup `pid` is in; empty when it cannot be read. */
function groupOf(pid: number): string {
  return unitNameOfCgroup(orNull(() => /^0::(.*)$/m.exec(readFileSync(`/proc/${pid}/cgroup`, "utf8"))?.[1]) ?? "");
}

/** What `read` gives, or null when it throws: a file that is not there, or a process that ended while it was read. */
function orNull<T>(read: ReadValue<T>): T | null {
  const attempted = attempt(read);
  return attempted.ok ? attempted.value : null;
}
