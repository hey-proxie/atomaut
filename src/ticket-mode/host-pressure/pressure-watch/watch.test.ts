/** HEY-159: when the disk or the CPU holds starts for 5 minutes the board names the run that causes it, and at 10 it stops that run's one heavy command */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { setSignals } from "../../board-signals/store.ts";
import type { HostSample } from "../sample.types.ts";
import { GB, hostSample, scopeSample, stall } from "../samples.test.support.ts";
import { bareShell, burnersOneAfterAnother, CPU_SOME, FIRST, heavyA, IO_FULL, LOOK_MS, MB, MINUTE_LOOKS, move, oneAfterAnother, pane, proc, reap, rig, SECOND, successive, whileFrozen, wrappedOneAfterAnother } from "./watch.test.support.ts";
import { PressureWatch } from "./watch.ts";

const THIRD = "agent-org-run-HEY_3";

test("HEY-159: io full at 86% with a start held for 5 minutes names the run whose reader moves the bytes, its command and its pid", async () => {
  const host = rig();
  const grow = heavyA(host);
  await host.looks(5 * MINUTE_LOOKS - 1, grow, IO_FULL);
  assert.deepEqual(host.signals(), [], "not before 5 minutes");
  await host.looks(2, grow, IO_FULL);
  const [signal, ...rest] = host.signals();
  assert.equal(rest.length, 0);
  assert.equal(signal.kind, "pressure-cause");
  assert.equal(signal.key, "HEY-1");
  assert.match(signal.reason, /^HEY-1's command `ugrep -rli foresay \.` \(pid 13\) moved [\d.]+ GB in 5 min while io full held 1 start; the board stops it at 10 min$/);
  assert.equal(signal.act, "the board stops the command at 10 min; to end it now, stop the run's command in its pane");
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
  assert.equal(host.stops[0].unit, FIRST);
  assert.deepEqual({ ...host.stops[0].body, figure: "x", heldMs: 0 }, { kind: "command-stopped", command: "ugrep -rli foresay .", pid: 13, resource: "io", heldMs: 0, figure: "x" });
  assert.ok(host.stops[0].body.heldMs >= 10 * 60_000);
  assert.match(host.stops[0].body.figure, /^\d+\.\d GB$/);
  assert.equal(host.told.length, 1);
  assert.equal(host.told[0], `${FIRST}: The board stopped your command \`ugrep -rli foresay .\` (pid 13): it held the host's disk for 10 minutes while other runs waited to start. Search inside your own worktree, and run heavy reads through \`atomaut budget run\`.`);
  assert.match(host.signals()[0].reason, /the board stopped it$/);
  await host.looks(1, grow, IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 13"], "10 s have not passed");
  await host.looks(1, grow, IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 13", "SIGKILL 13"], "it lives, so it is killed");
  assert.ok(host.sent.every((each: string) => each.endsWith("13")), "no other process: not B's, and neither the shell (10), the agent (11) nor the tool's shell (12)");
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
  const grow = (): void => { for (const pid of [13, 23, 33]) { const each = present(host.table.get(pid), "the process being grown in the loop"); host.table.set(pid, { ...each, diskBytes: each.diskBytes + 100 * MB }); } };
  await host.looks(11 * MINUTE_LOOKS, grow, IO_FULL);
  const [signal] = host.signals();
  assert.equal(signal.kind, "pressure-cause");
  assert.equal(signal.key, null);
  assert.match(signal.reason, /no single run causes it \(the largest, HEY-\d, has 3\d%\)/);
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
  const grow = (): void => { const reader = present(host.table.get(13), "the process with pid 13"); host.table.set(13, { ...reader, cpuTicks: reader.cpuTicks + 450 }); };
  await host.looks(5 * MINUTE_LOOKS + 1, grow, CPU_SOME);
  assert.match(host.signals()[0].reason, /^HEY-1's command `node burn\.js` \(pid 13\) used [\d.]+ CPU min in 5 min while cpu some held 1 start; the board stops it at 10 min$/);
  await host.looks(5 * MINUTE_LOOKS, grow, CPU_SOME);
  assert.deepEqual(host.sent, ["SIGTERM 13"]);
  assert.equal(host.stops[0].body.resource, "cpu");
  assert.match(host.told[0], /it held the host's CPU for 10 minutes/);
});

test("HEY-159: a heavy command in a budget scope is a command, though its parent is outside the run", async () => {
  const host = rig();
  host.put(proc({ pid: 10, ppid: 1, unit: FIRST, command: "bash" }), proc({ pid: 11, ppid: 10, unit: FIRST, command: "claude" }), proc({ pid: 40, ppid: 1, unit: FIRST, budget: true, command: "dd if=big of=/dev/null", diskBytes: GB }), ...pane(SECOND, 20));
  const grow = (): void => { const dd = present(host.table.get(40), "the command process with pid 40"); host.table.set(40, { ...dd, diskBytes: dd.diskBytes + 300 * MB }); };
  await host.looks(10 * MINUTE_LOOKS + 1, grow, IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 40"]);
});

test("HEY-159: the pane's shell and the agent are never the command, though they move the most", async () => {
  const host = rig();
  host.put(proc({ pid: 10, ppid: 1, unit: FIRST, command: "bash", diskBytes: GB }), proc({ pid: 11, ppid: 10, unit: FIRST, command: "claude", diskBytes: GB }), ...pane(SECOND, 20));
  const grow = (): void => { for (const pid of [10, 11]) { const each = present(host.table.get(pid), "the process being grown in the loop"); host.table.set(pid, { ...each, diskBytes: each.diskBytes + 500 * MB }); } };
  await host.looks(10 * MINUTE_LOOKS + 3, grow, IO_FULL);
  assert.deepEqual(host.sent, []);
  assert.match(host.signals()[0].reason, /HEY-1 caused it .* no command of it runs that may be stopped/);
});

test("HEY-159: a frozen run is left out, and after a stop the clocks start again so a second cause is named at 5 minutes and stopped at 10", async () => {
  const host = rig();
  const grow = heavyA(host);
  host.state.frozen = [SECOND];
  await host.looks(10 * MINUTE_LOOKS + 1, grow, IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 13"]);
  host.put(...pane(THIRD, 30, { command: "second reader", diskBytes: GB }));
  const second = (): void => { const reader = present(host.table.get(33), "the process with pid 33"); host.table.set(33, { ...reader, diskBytes: reader.diskBytes + 300 * MB }); };
  host.table.delete(13);
  await host.looks(5 * MINUTE_LOOKS - 1, second, IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 13"], "not before the clocks have run again");
  await host.looks(2, second, IO_FULL);
  assert.equal(host.signals()[0].key, "HEY-3");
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
  const stateDirectory = temporaryDirectory("watch-");
  const logged: string[] = [];
  const watch = new PressureWatch({ stateDir: stateDirectory, processes: async () => { throw new Error("EACCES: no"); }, startOf: async () => null, endedChildren: async () => [], hostDisk: async () => null, held: () => 1, frozen: () => [], signal: () => {}, stopped: () => {}, tell: () => {}, log: (line) => void logged.push(line) });
  for (let at = 5000; at < 60_000; at += 5000) await watch.onSample(hostSample({ at, ...IO_FULL, scopes: [scopeSample({ unit: FIRST, scope: `${FIRST}-1.scope`, bytes: GB })] }));
  assert.equal(logged.length, 1);
  assert.match(logged[0], /^host pressure: the pressure watch could not read the runs' processes: EACCES: no$/);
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
  const grow = (): void => { const reader = present(host.table.get(13), "the process with pid 13"); host.table.set(13, { ...reader, readBytes: reader.readBytes + 100 * MB }); host.state.disk = present(host.state.disk, "the host disk figure in the state") + 100 * MB; };
  await host.looks(5, grow, IO_FULL);
  assert.equal(host.told.length, 1);
  assert.match(host.told[0], /^agent-org-run-HEY_1: The board sees your command `grep -r foresay \/home` \(pid 13\) stalling the host's disk/);
  assert.deepEqual(host.signals(), []);
  assert.deepEqual(host.sent, []);
});

test("HEY-351: what an ended command moved before the hold names no run and stops nothing of its parent's", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { diskBytes: 500 * GB }), ...pane(SECOND, 20));
  const grow = (): void => move(host, 23, 100 * MB);
  await host.look(IO_FULL);
  reap(host);
  await host.looks(5 * MINUTE_LOOKS, grow, IO_FULL);
  assert.equal(host.signals()[0].key, "HEY-2");
  await host.looks(5 * MINUTE_LOOKS, grow, IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 23"]);
});

test("HEY-351: what an ended command moved within the hold is counted once", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { diskBytes: 5 * GB }), ...pane(SECOND, 20));
  await host.looks(11, () => move(host, 13, GB), IO_FULL);
  reap(host);
  await host.looks(5 * MINUTE_LOOKS + 1 - 11, () => {}, IO_FULL);
  assert.equal(host.signals()[0].reason, "HEY-1 caused it (10.0 GB in 5 min while io full held 1 start), and no command of it runs that may be stopped");
});

test("HEY-351: after the board stops a command, the parent that reaps it is not stopped for the command's bytes", async () => {
  const host = rig();
  const grow = heavyA(host);
  await host.looks(10 * MINUTE_LOOKS + 1, grow, IO_FULL);
  reap(host);
  await host.looks(10 * MINUTE_LOOKS + 3, () => {}, IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 13"]);
});

test("HEY-351: a parent's own CPU time is counted in full while its children end, as the kernel keeps theirs apart", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { cpuTicks: 450 }), ...pane(SECOND, 20));
  let childPid = 13;
  const grow = (): void => {
    const shell = present(host.table.get(12), "the parent process with pid 12");
    host.table.delete(childPid);
    childPid += 100;
    host.put({ ...shell, cpuTicks: shell.cpuTicks + 450 }, proc({ pid: childPid, ppid: 12, unit: FIRST, cpuTicks: 450 }));
  };
  await host.looks(10 * MINUTE_LOOKS + 1, grow, CPU_SOME);
  assert.deepEqual(host.sent, ["SIGTERM 12"]);
});

test("HEY-381: a shell whose readers follow one another is named at 5 minutes with the whole amount, and at 10 it is stopped with the reader that runs", async () => {
  const host = rig();
  bareShell(host);
  const grow = oneAfterAnother(host);
  await host.looks(5 * MINUTE_LOOKS + 1, grow, IO_FULL);
  assert.equal(host.signals()[0].reason, "HEY-1's command `bash -c tool` (pid 12) moved 17.6 GB in 5 min while io full held 1 start; the board stops it at 10 min");
  await host.looks(5 * MINUTE_LOOKS, grow, IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 12", "SIGTERM 105"]);
  assert.deepEqual(host.stops.map(({ body }) => [body.pid, body.command, body.figure]), [[12, "bash -c tool", "35.2 GB"]]);
  assert.match(host.told[0], /The board stopped your command `bash -c tool` \(pid 12\)/);
});

test("HEY-381: of two long readers one after the other, the first is stopped alone and the shell with the second", async () => {
  const host = rig();
  bareShell(host);
  host.put(proc({ pid: 13, ppid: 12, unit: FIRST }));
  await host.looks(10 * MINUTE_LOOKS + 1, () => move(host, 13, 300 * MB), IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 13"]);
  reap(host);
  host.put(proc({ pid: 14, ppid: 12, unit: FIRST }));
  await host.looks(10 * MINUTE_LOOKS + 1, () => move(host, 14, 300 * MB), IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 13", "SIGTERM 12", "SIGTERM 14"]);
});

test("HEY-381: a shell is not stopped after one heavy reader ended and a light command follows", async () => {
  const host = rig();
  bareShell(host);
  host.put(proc({ pid: 13, ppid: 12, unit: FIRST }));
  await host.looks(5 * MINUTE_LOOKS, () => move(host, 13, 300 * MB), IO_FULL);
  reap(host);
  host.put(proc({ pid: 14, ppid: 12, unit: FIRST }));
  await host.looks(5 * MINUTE_LOOKS + 1, () => move(host, 14, MB), IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 14"]);
});

test("HEY-381: what ended readers moved before the hold does not make their shell a loop", async () => {
  const host = rig();
  bareShell(host);
  host.put(proc({ pid: 13, ppid: 12, unit: FIRST, diskBytes: 50 * GB }), proc({ pid: 14, ppid: 12, unit: FIRST, diskBytes: 50 * GB }), proc({ pid: 15, ppid: 12, unit: FIRST }));
  await host.look(IO_FULL);
  reap(host, 13);
  reap(host, 14);
  await host.looks(10 * MINUTE_LOOKS, () => move(host, 15, MB), IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 15"]);
});

test("HEY-381: a loop with no reader running at 10 minutes is still stopped", async () => {
  const host = rig();
  bareShell(host);
  const grow = oneAfterAnother(host);
  await host.looks(10 * MINUTE_LOOKS, grow, IO_FULL);
  reap(host, 104);
  await host.look(IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 12"]);
});

test("HEY-381: after a loop is stopped, SIGKILL 10 s later goes only to those of its processes that still live with their start time", async () => {
  const host = rig();
  bareShell(host);
  const grow = oneAfterAnother(host);
  host.put(proc({ pid: 50, ppid: 12, unit: FIRST }), proc({ pid: 51, ppid: 50, unit: FIRST }));
  await host.looks(10 * MINUTE_LOOKS + 1, grow, IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 12", "SIGTERM 50", "SIGTERM 51", "SIGTERM 105"]);
  host.table.delete(50);
  host.state.reused.add(51);
  host.sent.length = 0;
  await host.looks(2, () => {}, IO_FULL);
  assert.deepEqual(host.sent, ["SIGKILL 12", "SIGKILL 105"]);
});

test("HEY-381: a reader below a wrapper is counted once, as one child of the command that starts the wrappers", async () => {
  const host = rig();
  bareShell(host);
  host.put(proc({ pid: 13, ppid: 12, unit: FIRST, command: "make" }));
  const grow = wrappedOneAfterAnother(host);
  await host.looks(5 * MINUTE_LOOKS + 1, grow, IO_FULL);
  assert.match(host.signals()[0].reason, /^HEY-1's command `make` \(pid 13\) moved 17\.6 GB in 5 min /);
});

test("HEY-381: a wrapper and its reader that ended together are one child, so one heavy wrapped command does not make its parent a loop", async () => {
  const host = rig();
  bareShell(host);
  host.put(proc({ pid: 13, ppid: 12, unit: FIRST, command: "sh" }), proc({ pid: 14, ppid: 13, unit: FIRST }));
  await host.looks(4 * MINUTE_LOOKS, () => { move(host, 13, 150 * MB); move(host, 14, 150 * MB); }, IO_FULL);
  reap(host, 14);
  reap(host, 13);
  host.put(proc({ pid: 15, ppid: 12, unit: FIRST }));
  await host.looks(6 * MINUTE_LOOKS + 1, () => move(host, 15, MB), IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 15"]);
});

test("HEY-381: a command that follows one the board stopped under the same shell is stopped with the shell, but one already stopped is not its parent's fault", async () => {
  const host = rig();
  bareShell(host);
  host.put(proc({ pid: 13, ppid: 12, unit: FIRST }));
  await host.looks(20 * MINUTE_LOOKS + 3, () => move(host, 13, 300 * MB), IO_FULL);
  assert.deepEqual(host.sent.filter((each) => each.startsWith("SIGTERM")), ["SIGTERM 13", "SIGTERM 13"]);
});

test("HEY-381: a loop that used the CPU through successive children is stopped on a cpu hold", async () => {
  const host = rig();
  bareShell(host);
  const grow = burnersOneAfterAnother(host);
  await host.looks(10 * MINUTE_LOOKS + 1, grow, CPU_SOME);
  assert.deepEqual(host.sent, ["SIGTERM 12", "SIGTERM 105"]);
});

test("HEY-381: a stopped tool shell is named by the command it was asked to run, not by its preamble", async () => {
  const host = rig();
  bareShell(host);
  const preamble = `/bin/bash -c source /home/a/.claude/shell-snapshots/snapshot-bash-1.sh 2>/dev/null || true && ${"shopt -u extglob && ".repeat(8)}`;
  host.put({ ...present(host.table.get(12), "the parent process with pid 12"), command: `${preamble}eval 'for f in big*; do\n sha256sum "$f"; done' < /dev/null && pwd -P >| /tmp/cwd` });
  const grow = oneAfterAnother(host);
  await host.looks(10 * MINUTE_LOOKS + 1, grow, IO_FULL);
  const asked = 'for f in big*; do sha256sum "$f"; done';
  assert.equal(host.stops[0].body.command, asked);
  assert.ok(host.signals()[0].reason.startsWith(`HEY-1's command \`${asked}\` (pid 12) moved `));
});

test("HEY-381: the agent is never stopped as the loop or as the parent of a stopped command, though its own commands follow one another", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10).slice(0, 2), ...pane(SECOND, 20));
  const grow = successive({
    start: (nth) => host.put(proc({ pid: 100 + nth, ppid: 11, unit: FIRST })),
    work: (nth) => move(host, 100 + nth, 300 * MB),
    end: (nth) => reap(host, 100 + nth),
  });
  await host.looks(20 * MINUTE_LOOKS + 2, grow, IO_FULL);
  assert.deepEqual(host.sent.filter((each) => each.startsWith("SIGTERM")), ["SIGTERM 105", "SIGTERM 110"]);
});

test("HEY-451: a held run alone that lifts the host's cpu some on an idle host is neither named nor stopped after 10 minutes", async () => {
  const host = rig();
  const grow = heavyA(host);
  const scopes = [scopeSample({ unit: FIRST, scope: `${FIRST}-1.scope`, bytes: GB, cpuSome: 99, isHeld: true })];
  await host.looks(10 * MINUTE_LOOKS + 2, grow, { ...CPU_SOME, inUse: 0.3, scopes });
  assert.deepEqual([host.signals(), host.sent, host.told], [[], [], []]);
});

test("HEY-464: a thawed run is not blamed for what it moved before the hold", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { diskBytes: 500 * GB }), ...pane(SECOND, 20));
  const grow = (): void => move(host, 23, 100 * MB);
  await whileFrozen(host, FIRST, () => host.looks(5, grow, IO_FULL));
  await host.looks(5 * MINUTE_LOOKS - 4, grow, IO_FULL);
  assert.equal(host.signals()[0].key, "HEY-2");
  await host.looks(5 * MINUTE_LOOKS, grow, IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 23"]);
});

test("HEY-464: a thawed run is not blamed for the CPU time it used before the hold", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { cpuTicks: 1500 * 6000 }), ...pane(SECOND, 20));
  const grow = (): void => host.put({ ...present(host.table.get(23), "the process with pid 23"), cpuTicks: present(host.table.get(23), "the process with pid 23").cpuTicks + 450 });
  await whileFrozen(host, FIRST, () => host.looks(5, grow, CPU_SOME));
  await host.looks(5 * MINUTE_LOOKS - 4, grow, CPU_SOME);
  assert.equal(host.signals()[0].key, "HEY-2");
  await host.looks(5 * MINUTE_LOOKS, grow, CPU_SOME);
  assert.deepEqual(host.sent, ["SIGTERM 23"]);
});

/**
 * A run with 500 GB from before the hold is frozen for 3 looks, and its command ends between the thaw and the next look: only the run that reads in the hold is named and stopped.
 *
 * @param seenFirst how many looks of the hold see the run before it is frozen
 */
async function assertNothingPassesAfterThaw(seenFirst: number): Promise<void> {
  const host = rig();
  host.put(...pane(FIRST, 10, { diskBytes: 500 * GB }), ...pane(SECOND, 20));
  const grow = (): void => move(host, 23, 100 * MB);
  await host.looks(seenFirst, grow, IO_FULL);
  await whileFrozen(host, FIRST, () => host.looks(3, grow, IO_FULL));
  reap(host);
  await host.looks(5 * MINUTE_LOOKS + 1 - seenFirst - 3, grow, IO_FULL);
  assert.equal(host.signals()[0].key, "HEY-2", `seen for ${seenFirst} looks before the freeze`);
  await host.looks(5 * MINUTE_LOOKS, grow, IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 23"], `seen for ${seenFirst} looks before the freeze`);
}

test("HEY-464: a command that ends between the thaw and the next look passes nothing from before the hold to its parent", async () => {
  await assertNothingPassesAfterThaw(0);
  await assertNothingPassesAfterThaw(3);
});

test("HEY-464: a command killed while its run is frozen passes nothing from before the hold to the parent that reaps it after the thaw", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { diskBytes: 500 * GB }), ...pane(SECOND, 20));
  const grow = (): void => move(host, 23, 100 * MB);
  await host.look(IO_FULL);
  await whileFrozen(host, FIRST, () => { host.table.delete(13); return host.looks(3, grow, IO_FULL); });
  move(host, 12, 500 * GB);
  await host.looks(5 * MINUTE_LOOKS - 3, grow, IO_FULL);
  assert.equal(host.signals()[0].key, "HEY-2");
  await host.looks(5 * MINUTE_LOOKS, grow, IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 23"]);
});

test("HEY-464: a thawed run counts what it moves after the thaw", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { diskBytes: 500 * GB }), ...pane(SECOND, 20));
  await whileFrozen(host, FIRST, () => host.looks(5, () => {}, IO_FULL));
  move(host, 13, 40 * GB);
  await host.looks(5 * MINUTE_LOOKS - 4, () => {}, IO_FULL);
  assert.match(host.signals()[0].reason, /^HEY-1's command `reader` \(pid 13\) moved 40\.0 GB in 5 min /);
});

test("HEY-464: a process born during the hold counts in full", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { diskBytes: 500 * GB }), ...pane(SECOND, 20));
  await whileFrozen(host, FIRST, () => host.looks(5, () => {}, IO_FULL));
  host.put(proc({ pid: 100, ppid: 12, unit: FIRST, command: "born", diskBytes: 30 * GB }));
  await host.looks(5 * MINUTE_LOOKS - 4, () => {}, IO_FULL);
  assert.match(host.signals()[0].reason, /^HEY-1's command `born` \(pid 100\) moved 30\.0 GB in 5 min /);
});

test("HEY-464: a frozen run's command is never stopped", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10), ...pane(SECOND, 20));
  await host.looks(2 * MINUTE_LOOKS, () => move(host, 13, GB), IO_FULL);
  await whileFrozen(host, FIRST, () => host.looks(9 * MINUTE_LOOKS, () => move(host, 23, MB), IO_FULL));
  assert.equal(host.signals()[0].reason, "HEY-1 caused it (23.0 GB in 10 min while io full held 1 start), and no command of it runs that may be stopped");
  assert.deepEqual(host.sent, []);
});

test("HEY-464: an unread process of a frozen run does not keep the board from stopping another run's command", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { unread: true }), ...pane(SECOND, 20));
  const grow = (): void => move(host, 23, 100 * MB);
  await host.look(IO_FULL);
  host.put({ ...present(host.table.get(13), "the process with pid 13"), cpuTicks: 450 });
  await whileFrozen(host, FIRST, () => host.looks(10 * MINUTE_LOOKS, grow, IO_FULL));
  assert.deepEqual(host.sent, ["SIGTERM 23"]);
});
