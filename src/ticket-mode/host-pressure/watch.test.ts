// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the processes, the clock and the signals are made up; no process is signalled and nothing is spawned
/** HEY-159: when the disk or the CPU holds starts for 5 minutes the board names the run that causes it, and at 10 it stops that run's one heavy command */
import assert from "node:assert/strict";
import { test } from "node:test";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { RunProcess } from "./run-processes.ts";
import type { HostSample } from "./sample.ts";
import { GB, hostSample, scopeSample, stall } from "./samples.test.support.ts";
import { type CommandStopped, PressureWatch, type WatchOptions } from "./watch.ts";

const FIRST = "agent-org-run-HEY_1";
const SECOND = "agent-org-run-HEY_2";
const THIRD = "agent-org-run-HEY_3";
const LOOK_MS = 5_000;
const MB = 1024 ** 2;

/**
 * A run's pane: its shell (the parent is outside the scope), its agent, a tool's shell and a command below it, which `reader` says more of. The pids are `first` to `first + 3` and the run is `unit`.
 *
 * @param unit the run's unit
 * @param first the pid of the shell
 * @param reader what the command below the tool's shell is
 */
const pane = (unit: string, first: number, reader: Partial<RunProcess> = {}): RunProcess[] => [
  proc({ pid: first, ppid: 1, unit, command: "bash" }), proc({ pid: first + 1, ppid: first, unit, command: "claude" }), proc({ pid: first + 2, ppid: first + 1, unit, command: "bash -c tool" }),
  proc({ pid: first + 3, ppid: first + 2, unit, command: "reader", ...reader }),
];

/**
 * One process, in the pane scope of its run or, with `budget`, in a heavy command's.
 *
 * @param made what the process is: its pid, its parent and its run's unit, and what else it names
 */
function proc(made: Pick<RunProcess, "pid" | "ppid" | "unit"> & Partial<RunProcess>): RunProcess {
  const budget = made.budget === true;
  return { started: 1000 + made.pid, command: `cmd-${made.pid}`, argv: [], readBytes: 0, diskBytes: 0, cpuTicks: 0, reapedTicks: 0, scope: budget ? `${made.unit}-cmd-1.scope` : `${made.unit}-1.scope`, budget, ...made };
}

/**
 * The first run's reader reads 300 MB at each look, and the other run's reader is idle: what the host holds, and what to call before each look to grow it.
 *
 * @param host the made-up host the processes are put on
 */
function heavyA(host: ReturnType<typeof rig>): () => void {
  host.put(...pane(FIRST, 10, { command: "ugrep -rli foresay .", diskBytes: 5 * GB }), ...pane(SECOND, 20));
  return () => { const reader = host.table.get(13)!; host.table.set(13, { ...reader, diskBytes: reader.diskBytes + 300 * MB }); };
}

/**
 * A watch over a made-up host: the processes it reads, the starts held, the frozen runs, and what it signalled, logged, told and wrote.
 *
 * @param options the windows and marks the watch is given in place of its defaults
 */
function rig(options: Partial<WatchOptions> = {}) {
  const stateDir = tmpDir("watch-");
  const table = new Map<number, RunProcess>();
  const sent: string[] = [];
  const stops: { unit: string; body: CommandStopped }[] = [];
  const told: string[] = [];
  const logged: string[] = [];
  const state = { held: 1, frozen: [] as string[], reused: new Set<number>(), disk: null as number | null };
  const watch = new PressureWatch({
    stateDir,
    processes: async (scopes) => [...table.values()].filter((each) => scopes.includes(each.scope)),
    startOf: async (pid) => (state.reused.has(pid) ? 99_999 : table.get(pid)?.started ?? null),
    hostDisk: async () => (state.disk === null ? null : { read: state.disk, written: 0 }),
    held: () => state.held,
    frozen: () => state.frozen,
    signal: (pid, signal) => void sent.push(`${signal} ${pid}`),
    stopped: (unit, body) => void stops.push({ unit, body }),
    tell: (unit, text) => void told.push(`${unit}: ${text}`),
    log: (line) => void logged.push(line),
  }, options);
  let at = 0;
  const look = async (over: Partial<HostSample> = {}): Promise<void> => {
    const scopes = [...new Set([...table.values()].map(({ scope, unit }) => `${unit}|${scope}`))].map((each) => each.split("|") as [string, string]);
    await watch.onSample(hostSample({ at: (at += LOOK_MS), scopes: scopes.map(([unit, scope]) => scopeSample({ unit, scope, bytes: GB })), ...over }));
  };
  const looks = async (count: number, grow: () => void, over: Partial<HostSample> = {}): Promise<void> => {
    for (let done = 0; done < count; done += 1) { grow(); await look(over); }
  };
  const put = (...processes: RunProcess[]): void => processes.forEach((each) => table.set(each.pid, each));
  const signals = () => loadSignals(stateDir);
  return { watch, table, sent, stops, told, logged, state, look, looks, put, signals, stateDir };
}

/**
 * End the process `pid` and have its parent reap it: the kernel adds what it moved on the disk to the parent's figure.
 *
 * @param host the made-up host the process is on
 * @param pid the process that ends
 */
function reap(host: ReturnType<typeof rig>, pid: number): void {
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
function move(host: ReturnType<typeof rig>, pid: number, by: number): void {
  const each = host.table.get(pid)!;
  host.table.set(pid, { ...each, diskBytes: each.diskBytes + by });
}

const IO_FULL: Partial<HostSample> = { psi: { memory: stall(), cpu: stall(), io: stall(90, 86) } };
const CPU_SOME: Partial<HostSample> = { psi: { memory: stall(), cpu: stall(95), io: stall() } };
const MINUTE_LOOKS = 12;

test("HEY-159: io full at 86% with a start held for 5 minutes names the run whose reader moves the bytes, its command and its pid", async () => {
  const host = rig();
  const grow = heavyA(host);
  await host.looks(5 * MINUTE_LOOKS - 1, grow, IO_FULL);
  assert.deepEqual(host.signals(), [], "not before 5 minutes");
  await host.looks(2, grow, IO_FULL);
  const [signal, ...rest] = host.signals();
  assert.equal(rest.length, 0);
  assert.equal(signal!.kind, "pressure-cause");
  assert.equal(signal!.key, "HEY-1");
  assert.match(signal!.reason, /^HEY-1's command `ugrep -rli foresay \.` \(pid 13\) moved [\d.]+ GB in 5 min while io full held 1 start; the board stops it at 10 min$/);
  assert.equal(signal!.act, "the board stops the command at 10 min; to end it now, stop the run's command in its pane");
  assert.deepEqual(host.sent, [], "nothing is stopped at 5 minutes");
  assert.deepEqual(host.told, [], "and the worker is told nothing");
});

test("HEY-159: at 10 minutes the reader alone gets SIGTERM, SIGKILL 10 s later while it lives; the run's log and its worker are told; the shell and agent are never signalled", async () => {
  const host = rig();
  const grow = heavyA(host);
  await host.looks(10 * MINUTE_LOOKS, grow, IO_FULL);
  assert.deepEqual(host.sent, [], "the first look starts the hold, so 120 looks are 595 s");
  await host.looks(1, grow, IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 13"]);
  assert.equal(host.stops.length, 1);
  assert.equal(host.stops[0]!.unit, FIRST);
  assert.deepEqual({ ...host.stops[0]!.body, figure: "x", heldMs: 0 }, { kind: "command-stopped", command: "ugrep -rli foresay .", pid: 13, resource: "io", heldMs: 0, figure: "x" });
  assert.ok(host.stops[0]!.body.heldMs >= 10 * 60_000);
  assert.match(host.stops[0]!.body.figure, /^\d+\.\d GB$/);
  assert.equal(host.told.length, 1);
  assert.equal(host.told[0], `${FIRST}: The board stopped your command \`ugrep -rli foresay .\` (pid 13): it held the host's disk for 10 minutes while other runs waited to start. Search inside your own worktree, and run heavy reads through \`atomaut budget run\`.`);
  assert.match(host.signals()[0]!.reason, /the board stopped it$/);
  await host.looks(1, grow, IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 13"], "10 s have not passed");
  await host.looks(1, grow, IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 13", "SIGKILL 13"], "it lives, so it is killed");
  assert.ok(host.sent.every((each) => /13$/.test(each)), "no other process: not B's, and neither the shell (10), the agent (11) nor the tool's shell (12)");
});

test("HEY-159: a command that ended after SIGTERM is not killed", async () => {
  const host = rig();
  const grow = heavyA(host);
  await host.looks(10 * MINUTE_LOOKS + 1, grow, IO_FULL);
  host.table.delete(13);
  await host.looks(3, () => {}, IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 13"]);
});

test("HEY-159: with no start held, nothing is named or stopped however long the disk is pressed", async () => {
  const host = rig();
  const grow = heavyA(host);
  host.state.held = 0;
  await host.looks(11 * MINUTE_LOOKS, grow, IO_FULL);
  assert.deepEqual(host.signals(), []);
  assert.deepEqual(host.sent, []);
});

test("HEY-159: memory pressure is Relief's: nothing is named or stopped while it presses", async () => {
  const host = rig();
  const grow = heavyA(host);
  await host.looks(11 * MINUTE_LOOKS, grow, { psi: { memory: stall(30, 5), cpu: stall(), io: stall(90, 86) } });
  assert.deepEqual(host.signals(), []);
  assert.deepEqual(host.sent, []);
});

test("HEY-159: when no run has half of the bytes the signal says so, and nothing is stopped", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { diskBytes: GB }), ...pane(SECOND, 20, { diskBytes: GB }), ...pane(THIRD, 30, { diskBytes: GB }));
  const grow = (): void => { for (const pid of [13, 23, 33]) { const each = host.table.get(pid)!; host.table.set(pid, { ...each, diskBytes: each.diskBytes + 100 * MB }); } };
  await host.looks(11 * MINUTE_LOOKS, grow, IO_FULL);
  const [signal] = host.signals();
  assert.equal(signal!.kind, "pressure-cause");
  assert.equal(signal!.key, null);
  assert.match(signal!.reason, /no single run causes it \(the largest, HEY-\d, has 3\d%\)/);
  assert.deepEqual(host.sent, []);
  assert.deepEqual(host.stops, []);
});

test("HEY-159: a pid that another process has reused since it was named is not signalled", async () => {
  const host = rig();
  const grow = heavyA(host);
  await host.looks(10 * MINUTE_LOOKS - 1, grow, IO_FULL);
  host.state.reused.add(13);
  await host.looks(3, grow, IO_FULL);
  assert.deepEqual(host.sent, []);
  assert.deepEqual(host.stops, []);
});

test("HEY-159: a hold survives one quiet look and ends after three, which empties the signal", async () => {
  const host = rig();
  const grow = heavyA(host);
  await host.looks(5 * MINUTE_LOOKS + 2, grow, IO_FULL);
  assert.equal(host.signals().length, 1);
  await host.looks(1, grow);
  assert.equal(host.signals().length, 1, "one quiet look ends nothing");
  await host.looks(1, grow, IO_FULL);
  await host.looks(2, grow);
  assert.equal(host.signals().length, 1, "two quiet looks in a row do not either: the quiet count started again");
  await host.looks(1, grow);
  assert.deepEqual(host.signals(), [], "the third quiet look in a row ends the hold");
  await host.looks(5 * MINUTE_LOOKS - 1, grow, IO_FULL);
  assert.deepEqual(host.signals(), [], "a new hold starts its clocks again");
});

test("HEY-159: a cpu hold names and stops the run that used the CPU, by CPU ticks", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { command: "node burn.js", cpuTicks: 10 }), ...pane(SECOND, 20));
  const grow = (): void => { const reader = host.table.get(13)!; host.table.set(13, { ...reader, cpuTicks: reader.cpuTicks + 450 }); };
  await host.looks(5 * MINUTE_LOOKS + 1, grow, CPU_SOME);
  assert.match(host.signals()[0]!.reason, /^HEY-1's command `node burn\.js` \(pid 13\) used [\d.]+ CPU min in 5 min while cpu some held 1 start; the board stops it at 10 min$/);
  await host.looks(5 * MINUTE_LOOKS, grow, CPU_SOME);
  assert.deepEqual(host.sent, ["SIGTERM 13"]);
  assert.equal(host.stops[0]!.body.resource, "cpu");
  assert.match(host.told[0]!, /it held the host's CPU for 10 minutes/);
});

test("HEY-159: a heavy command in a budget scope is a command, though its parent is outside the run", async () => {
  const host = rig();
  host.put(proc({ pid: 10, ppid: 1, unit: FIRST, command: "bash" }), proc({ pid: 11, ppid: 10, unit: FIRST, command: "claude" }), proc({ pid: 40, ppid: 1, unit: FIRST, budget: true, command: "dd if=big of=/dev/null", diskBytes: GB }), ...pane(SECOND, 20));
  const grow = (): void => { const dd = host.table.get(40)!; host.table.set(40, { ...dd, diskBytes: dd.diskBytes + 300 * MB }); };
  await host.looks(10 * MINUTE_LOOKS + 1, grow, IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 40"]);
});

test("HEY-159: the pane's shell and the agent are never the command, though they move the most", async () => {
  const host = rig();
  host.put(proc({ pid: 10, ppid: 1, unit: FIRST, command: "bash", diskBytes: GB }), proc({ pid: 11, ppid: 10, unit: FIRST, command: "claude", diskBytes: GB }), ...pane(SECOND, 20));
  const grow = (): void => { for (const pid of [10, 11]) { const each = host.table.get(pid)!; host.table.set(pid, { ...each, diskBytes: each.diskBytes + 500 * MB }); } };
  await host.looks(10 * MINUTE_LOOKS + 3, grow, IO_FULL);
  assert.deepEqual(host.sent, []);
  assert.match(host.signals()[0]!.reason, /HEY-1 caused it .* no command of it runs that may be stopped/);
});

test("HEY-159: a frozen run is left out, and after a stop the clocks start again so a second cause is named at 5 minutes and stopped at 10", async () => {
  const host = rig();
  const grow = heavyA(host);
  host.state.frozen = [SECOND];
  await host.looks(10 * MINUTE_LOOKS + 1, grow, IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 13"]);
  host.put(...pane(THIRD, 30, { command: "second reader", diskBytes: GB }));
  const second = (): void => { const reader = host.table.get(33)!; host.table.set(33, { ...reader, diskBytes: reader.diskBytes + 300 * MB }); };
  host.table.delete(13);
  await host.looks(5 * MINUTE_LOOKS - 1, second, IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 13"], "not before the clocks have run again");
  await host.looks(2, second, IO_FULL);
  assert.equal(host.signals()[0]!.key, "HEY-3");
  await host.looks(5 * MINUTE_LOOKS + 1, second, IO_FULL);
  assert.deepEqual(host.sent.filter((each) => each.startsWith("SIGTERM")), ["SIGTERM 13", "SIGTERM 33"]);
});

test("HEY-159: a sample that cannot be read counts as a quiet look", async () => {
  const host = rig();
  const grow = heavyA(host);
  await host.looks(5 * MINUTE_LOOKS + 2, grow, IO_FULL);
  for (let done = 0; done < 3; done += 1) await host.watch.onSample({ at: 1e9 + done, unavailable: "no psi", cores: 4, freeBytes: GB });
  assert.deepEqual(host.signals(), []);
});

test("HEY-159: a process table that cannot be read is said once and stops nothing", async () => {
  const stateDir = tmpDir("watch-");
  const logged: string[] = [];
  const watch = new PressureWatch({ stateDir, processes: async () => { throw new Error("EACCES: no"); }, startOf: async () => null, hostDisk: async () => null, held: () => 1, frozen: () => [], signal: () => {}, stopped: () => {}, tell: () => {}, log: (line) => void logged.push(line) });
  for (let at = 5000; at < 60_000; at += 5000) await watch.onSample(hostSample({ at, ...IO_FULL, scopes: [scopeSample({ unit: FIRST, scope: `${FIRST}-1.scope`, bytes: GB })] }));
  assert.equal(logged.length, 1);
  assert.match(logged[0]!, /^host pressure: the pressure watch could not read the runs' processes: EACCES: no$/);
});

test("HEY-159: the first look empties a pressure-cause list that an instance which died left behind", async () => {
  const host = rig();
  setSignals(host.stateDir, "pressure-watch", [{ kind: "pressure-cause", key: "HEY-1", reason: "stale", since: 1, act: "none" }]);
  assert.equal(host.signals().length, 1);
  await host.look();
  assert.deepEqual(host.signals(), []);
});

test("HEY-274: no run is named or stopped for a disk or CPU stall the board causes itself, though a run moves the most of all runs", async () => {
  const host = rig();
  const grow = heavyA(host);
  const scopes = [scopeSample({ unit: FIRST, scope: `${FIRST}-1.scope`, bytes: GB })];
  for (const [over, own] of [[IO_FULL, "io"], [CPU_SOME, "cpu"]] as const) {
    for (let at = 0; at <= 11 * 60_000; at += LOOK_MS) { grow(); await host.watch.onSample(hostSample({ at, scopes, ...over }), [own]); }
  }
  assert.deepEqual([host.signals(), host.sent], [[], []]);
});

test("HEY-274: a run's hold on the disk ends when the board becomes the disk's main cause, though the CPU stalls too", async () => {
  const host = rig();
  const grow = heavyA(host);
  await host.looks(6 * MINUTE_LOOKS, grow, IO_FULL);
  assert.equal(host.signals().length, 1, "the run is named first");
  const scopes = [scopeSample({ unit: FIRST, scope: `${FIRST}-1.scope`, bytes: GB })];
  const both: Partial<HostSample> = { psi: { memory: stall(), cpu: stall(95), io: stall(90, 86) } };
  for (let at = 6 * 60_000 + LOOK_MS; at <= 11 * 60_000; at += LOOK_MS) { grow(); await host.watch.onSample(hostSample({ at, scopes, ...both }), ["io"]); }
  assert.deepEqual(host.sent, []);
});

test("HEY-326: with no start held, the run that reads most of a pressed disk is told through the watch, and nothing is named or stopped", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { command: "grep -r foresay /home" }), ...pane(SECOND, 20));
  host.state.held = 0;
  host.state.disk = 0;
  const grow = (): void => { const reader = host.table.get(13)!; host.table.set(13, { ...reader, readBytes: reader.readBytes + 100 * MB }); host.state.disk! += 100 * MB; };
  await host.looks(5, grow, IO_FULL);
  assert.equal(host.told.length, 1);
  assert.match(host.told[0]!, /^agent-org-run-HEY_1: The board sees your command `grep -r foresay \/home` \(pid 13\) stalling the host's disk/);
  assert.deepEqual(host.signals(), []);
  assert.deepEqual(host.sent, []);
});

test("HEY-351: what an ended command moved before the hold names no run and stops nothing of its parent's", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { diskBytes: 500 * GB }), ...pane(SECOND, 20));
  const grow = (): void => move(host, 23, 100 * MB);
  await host.look(IO_FULL);
  reap(host, 13);
  await host.looks(5 * MINUTE_LOOKS, grow, IO_FULL);
  assert.equal(host.signals()[0]!.key, "HEY-2");
  await host.looks(5 * MINUTE_LOOKS, grow, IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 23"]);
});

test("HEY-351: what an ended command moved within the hold is counted once", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { diskBytes: 5 * GB }), ...pane(SECOND, 20));
  await host.looks(11, () => move(host, 13, GB), IO_FULL);
  reap(host, 13);
  await host.looks(5 * MINUTE_LOOKS + 1 - 11, () => {}, IO_FULL);
  assert.equal(host.signals()[0]!.reason, "HEY-1 caused it (10.0 GB in 5 min while io full held 1 start), and no command of it runs that may be stopped");
});

test("HEY-351: after the board stops a command, the parent that reaps it is not stopped for the command's bytes", async () => {
  const host = rig();
  const grow = heavyA(host);
  await host.looks(10 * MINUTE_LOOKS + 1, grow, IO_FULL);
  reap(host, 13);
  await host.looks(10 * MINUTE_LOOKS + 3, () => {}, IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 13"]);
});

test("HEY-351: a parent's own CPU time is counted in full while its children end, as the kernel keeps theirs apart", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { cpuTicks: 450 }), ...pane(SECOND, 20));
  let childPid = 13;
  const grow = (): void => {
    const shell = host.table.get(12)!;
    host.table.delete(childPid);
    childPid += 100;
    host.put({ ...shell, cpuTicks: shell.cpuTicks + 450 }, proc({ pid: childPid, ppid: 12, unit: FIRST, cpuTicks: 450 }));
  };
  await host.looks(10 * MINUTE_LOOKS + 1, grow, CPU_SOME);
  assert.deepEqual(host.sent, ["SIGTERM 12"]);
});
