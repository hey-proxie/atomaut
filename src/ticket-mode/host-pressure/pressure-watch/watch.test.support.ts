// @ts-check
/** The made-up host the watch's tests run on: its panes, its processes, and a {@link PressureWatch} over them. */
import { present } from "../../../lib/present.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { loadSignals } from "../../board-signals/store.ts";
import type { RunProcess } from "../host-readings/run-processes.types.ts";
import type { HostSample } from "../sample.types.ts";
import { GB, hostSample, scopeSample, stall } from "../samples.test.support.ts";
import { PressureWatch } from "./watch.ts";
import type { Act, Grow, MadeUpDone, MadeUpState, StopTold, Successive, Undo } from "./watch.types.ts";

export const FIRST = "agent-org-run-HEY_1";
export const SECOND = "agent-org-run-HEY_2";
export const LOOK_MS = 5000;
export const MB = 1024 ** 2;
export const MINUTE_LOOKS = 12;
export const IO_FULL: Partial<HostSample> = { psi: { memory: stall(), cpu: stall(), io: stall(90, 86) } };
export const CPU_SOME: Partial<HostSample> = { psi: { memory: stall(), cpu: stall(95), io: stall() } };

/**
 * The first run's reader reads 300 MB at each look, and the other run's reader is idle: what the host holds, and what to call before each look to grow it.
 *
 * @param host the made-up host the processes are put on
 */
export function heavyA(host: ReturnType<typeof rig>): Undo {
  host.put(...pane(FIRST, 10, { command: "ugrep -rli foresay .", diskBytes: 5 * GB }), ...pane(SECOND, 20));
  return () => { const reader = present(host.table.get(13), "the reader process with pid 13"); host.table.set(13, { ...reader, diskBytes: reader.diskBytes + 300 * MB }); };
}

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
  const state: MadeUpState = { held: 1, frozen: [], reused: new Set(), zombies: new Map(), disk: null };
  return { table, ...done, state, seams: { ...readsOf(table, state), ...actsOn(done) } };
}

/** What a watch reads of the processes of `table` and of the `state` of the host. */
function readsOf(table: ReadonlyMap<number, RunProcess>, state: MadeUpState) {
  return {
    processes: async (scopes: readonly string[]) => table.values().filter((each) => scopes.includes(each.scope)).toArray(),
    startOf: async (pid: number) => (state.reused.has(pid) ? 99_999 : (table.get(pid) ?? state.zombies.get(pid))?.started ?? null),
    endedChildren: async (pid: number) => state.zombies.values().filter(({ ppid }) => ppid === pid).toArray(),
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

/**
 * A first run whose tool's shell (pid 12) has nothing below it yet, beside an idle second run.
 *
 * @param host the made-up host the runs are put on
 */
export function bareShell(host: ReturnType<typeof rig>): void {
  host.put(...pane(FIRST, 10).slice(0, 3), ...pane(SECOND, 20));
}

/** How many looks each reader of a loop lives. */
const READER_LOOKS = 24;

/**
 * The growth of a shell whose readers follow one another, each reading 300 MB a look and then reaped into it. The first reader is pid 100.
 *
 * @param host the made-up host the shell is on
 */
export function oneAfterAnother(host: ReturnType<typeof rig>): Grow {
  return successive({
    start: (nth) => host.put(proc({ pid: 100 + nth, ppid: 12, unit: FIRST, command: `sha256sum big${100 + nth}` })),
    work: (nth) => move(host, 100 + nth, 300 * MB),
    end: (nth) => reap(host, 100 + nth),
  });
}

/**
 * End the process `pid` of the made-up host, unreaped: it leaves the processes, and its pid keeps its start time.
 *
 * @param host the made-up host the process is on
 * @param pid the process
 */
export function end(host: ReturnType<typeof rig>, pid = 13): void {
  host.state.zombies.set(pid, present(host.table.get(pid), "the process with the given pid"));
  host.table.delete(pid);
}

/**
 * End the process `pid` and have its parent reap it: the kernel adds what it moved on the disk to the parent's figure.
 *
 * @param host the made-up host the process is on
 */
export function reap(host: ReturnType<typeof rig>, pid = 13): void {
  const { ppid, diskBytes } = present((host.table.get(pid) ?? host.state.zombies.get(pid)), "the process or zombie with the given pid");
  host.table.delete(pid);
  host.state.zombies.delete(pid);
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
  const each = present(host.table.get(pid), "the process with the given pid");
  host.table.set(pid, { ...each, diskBytes: each.diskBytes + by });
}

/** The pid of the `nth` wrapper that `make` starts; its reader has the next one. */
const shellOf = (nth: number): number => 100 + 2 * nth;

/**
 * The growth of `make` (pid 13) that runs one `sh` after another, each with a reader below it; both end together.
 *
 * @param host the made-up host `make` is on
 */
export function wrappedOneAfterAnother(host: ReturnType<typeof rig>): Grow {
  const end = (nth: number): void => {
    reap(host, shellOf(nth) + 1);
    reap(host, shellOf(nth));
  };
  return successive({
    start: (nth) => host.put(proc({ pid: shellOf(nth), ppid: 13, unit: FIRST, command: "sh" }), proc({ pid: shellOf(nth) + 1, ppid: shellOf(nth), unit: FIRST })),
    work: (nth) => move(host, shellOf(nth) + 1, 300 * MB),
    end,
  });
}

/**
 * The growth of a shell whose children follow one another, each using 450 CPU ticks a look, which the kernel keeps apart from the shell's.
 *
 * @param host the made-up host the shell is on
 */
export function burnersOneAfterAnother(host: ReturnType<typeof rig>): Grow {
  return successive({
    start: (nth) => host.put(proc({ pid: 100 + nth, ppid: 12, unit: FIRST })),
    work: (nth) => host.put({ ...present(host.table.get(100 + nth), "the host process for the nth start"), cpuTicks: present(host.table.get(100 + nth), "the host process for the nth start").cpuTicks + 450 }),
    end: (nth) => void host.table.delete(100 + nth),
  });
}

/**
 * Looks at a shell that starts one child after another, each living {@link READER_LOOKS} looks: `start` puts the child of the next number, `work` is what it does at a look, `end` takes it off.
 *
 * @param child the child's start, its work at one look and its end, each by its number from 0
 */
export function successive(child: Successive): Grow {
  let looks = 0;
  return () => {
    const nth = Math.floor(looks / READER_LOOKS);
    if (looks % READER_LOOKS === 0) follow(child, nth);
    child.work(nth);
    looks += 1;
  };
}

/** Put the `child` of the number `nth` in the place of the one before it. */
function follow(child: Successive, nth: number): void {
  if (nth > 0) child.end(nth - 1);
  child.start(nth);
}

/**
 * Do `act` while the run of `unit` is frozen, then thaw it.
 *
 * @param host the made-up host
 * @param unit the run to freeze
 * @param act the looks taken while it is frozen
 */
export async function whileFrozen(host: ReturnType<typeof rig>, unit: string, act: Act): Promise<void> {
  const { state } = host;
  state.frozen = [unit];
  await act();
  state.frozen = [];
}
