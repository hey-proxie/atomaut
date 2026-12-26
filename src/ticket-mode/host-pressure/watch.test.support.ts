// @ts-check
/** The made-up host the watch's tests run on: its panes, its processes, and a {@link PressureWatch} over them. */
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { loadSignals } from "../board-signals/store.ts";
import type { RunProcess } from "./run-processes.types.ts";
import type { HostSample } from "./sample.types.ts";
import { GB, hostSample, scopeSample } from "./samples.test.support.ts";
import { PressureWatch } from "./watch.ts";
import type { StopTold, Grow, MadeUpState, MadeUpDone } from "./watch.types.ts";

export const FIRST = "agent-org-run-HEY_1";
export const SECOND = "agent-org-run-HEY_2";
export const LOOK_MS = 5_000;
export const MB = 1024 ** 2;

/**
 * A run's pane: its shell (the parent is outside the scope), its agent, a tool's shell and a command below it, which `reader` says more of. The pids are `first` to `first + 3` and the run is `unit`.
 *
 * @param unit the run's unit
 * @param first the pid of the shell
 * @param reader what the command below the tool's shell is
 */
export const pane = (unit: string, first: number, reader: Partial<RunProcess> = {}): RunProcess[] => [
  proc({ pid: first, ppid: 1, unit, command: "bash" }), proc({ pid: first + 1, ppid: first, unit, command: "claude" }), proc({ pid: first + 2, ppid: first + 1, unit, command: "bash -c tool" }),
  proc({ pid: first + 3, ppid: first + 2, unit, command: "reader", ...reader }),
];

/**
 * One process, in the pane scope of its run or, with `budget`, in a heavy command's.
 *
 * @param made what the process is: its pid, its parent and its run's unit, and what else it names
 */
export function proc(made: Pick<RunProcess, "pid" | "ppid" | "unit"> & Partial<RunProcess>): RunProcess {
  const isBudget = made.budget === true;
  return { started: 1000 + made.pid, command: `cmd-${made.pid}`, argv: [], readBytes: 0, diskBytes: 0, cpuTicks: 0, reapedTicks: 0, scope: isBudget ? `${made.unit}-cmd-1.scope` : `${made.unit}-1.scope`, budget: isBudget, ...made };
}

/**
 * End the process `pid` and have its parent reap it: the kernel adds what it moved on the disk to the parent's figure.
 *
 * @param host the made-up host the process is on
 */
export function reap(host: ReturnType<typeof rig>, pid = 13): void {
  const { ppid, diskBytes } = host.table.get(pid)!;
  host.table.delete(pid);
  move(host, ppid, diskBytes);
}

/**
 * Add `by` to what the process `pid` of the made-up host has moved on the disk.
 *
 * @param host the made-up host the process is on
 * @param pid the process
 * @param by the bytes it moves
 */
export function move(host: ReturnType<typeof rig>, pid: number, by: number): void {
  const each = host.table.get(pid)!;
  host.table.set(pid, { ...each, diskBytes: each.diskBytes + by });
}

/** A watch over a made-up host: the processes it reads, the starts held, the frozen runs, and what it signalled, logged, told and wrote. */
export function rig() {
  const stateDirectory = temporaryDirectory("watch-");
  const host = madeUpHost();
  const watch = new PressureWatch({ stateDir: stateDirectory, ...host.seams });
  const put = (...processes: RunProcess[]): void => { for (const each of processes) host.table.set(each.pid, each) };
  const signals = () => loadSignals(stateDirectory);
  return { watch, ...host, ...looksOf(watch, host.table), put, signals, stateDir: stateDirectory };
}

/** The processes of a made-up host, what it holds, what was done to it, and the seams a watch acts on it through. */
function madeUpHost() {
  const table = new Map<number, RunProcess>();
  const done: MadeUpDone = { sent: [], stops: [], told: [], logged: [] };
  const state: MadeUpState = { held: 1, frozen: [], reused: new Set(), disk: null };
  return { table, ...done, state, seams: { ...readsOf(table, state), ...actsOn(done) } };
}

/** What a watch reads of the processes of `table` and of the `state` of the host. */
function readsOf(table: ReadonlyMap<number, RunProcess>, state: MadeUpState) {
  return {
    processes: async (scopes: readonly string[]) => table.values().filter((each) => scopes.includes(each.scope)).toArray(),
    startOf: async (pid: number) => (state.reused.has(pid) ? 99_999 : table.get(pid)?.started ?? null),
    hostDisk: async () => (state.disk === null ? null : { read: state.disk, written: 0 }),
    held: () => state.held,
    frozen: () => state.frozen,
  };
}

/** The acts of a watch, each written down in `done`. */
function actsOn(done: MadeUpDone) {
  const { sent, stops, told, logged } = done;
  return {
    signal: (pid: number, signal: "SIGTERM" | "SIGKILL") => void sent.push(`${signal} ${pid}`),
    stopped: (unit: string, body: StopTold["body"]) => void stops.push({ unit, body }),
    tell: (unit: string, text: string) => void told.push(`${unit}: ${text}`),
    log: (line: string) => void logged.push(line),
  };
}

/** The looks of `watch` at the processes of `table`: one, and a number of them with the host grown before each. */
function looksOf(watch: PressureWatch, table: ReadonlyMap<number, RunProcess>) {
  let at = 0;
  const look = async (over: Partial<HostSample> = {}): Promise<void> => {
    const keys = new Set(table.values().map(({ scope, unit }) => `${unit}|${scope}`));
    const scopes = keys.values().map((each) => each.split("|") as [string, string]).toArray();
    await watch.onSample(hostSample({ at: (at += LOOK_MS), scopes: scopes.map(([unit, scope]) => scopeSample({ unit, scope, bytes: GB })), ...over }));
  };
  const looks = async (count: number, grow: Grow, over: Partial<HostSample> = {}): Promise<void> => {
    for (let done = 0; done < count; done += 1) { grow(); await look(over); }
  };
  return { look, looks };
}
