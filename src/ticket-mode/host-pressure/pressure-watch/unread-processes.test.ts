/** HEY-460: a process the board may not read is unknown to the pressure watch, not absent: nothing is blamed or stopped for what it may have done */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import type { RunProcess } from "../host-readings/run-processes.types.ts";
import type { HostSample } from "../sample.types.ts";
import { GB, hostSample, scopeSample, stall } from "../samples.test.support.ts";
import { ReadNotice } from "./read-notice.ts";
import type { Host } from "./unread-processes.test.types.ts";
import { FIRST, LOOK_MS, MB, move, pane, proc, rig, SECOND } from "./watch.test.support.ts";

const IO_FULL: Partial<HostSample> = { psi: { memory: stall(), cpu: stall(), io: stall(90, 86) } };
const CPU_SOME: Partial<HostSample> = { psi: { memory: stall(), cpu: stall(95), io: stall() } };
const MINUTE_LOOKS = 12;

const set = (host: Host, pid: number, over: Partial<RunProcess>): void => void host.table.set(pid, { ...present(host.table.get(pid), "the process the setter names"), ...over });
const spend = (host: Host, pid: number, ticks: number): void => set(host, pid, { cpuTicks: present(host.table.get(pid), "the process the setter names").cpuTicks + ticks });
/** The `stat` of run 1's process 13 on `host` is refused: nothing of it is known. */
const hideStat = (host: Host): void => set(host, 13, { unread: true, ppid: 0, started: 0, cpuTicks: 0, reapedTicks: 0, diskBytes: 0, readBytes: 0 });
const reasonOf = (host: Host): string => host.signals()[0].reason;

/** Run 1 with an unread process (pid 13), which `over` says more of, and run 2 with a reader (pid 23) that moves a little at each look. */
function hiddenA(over: Partial<RunProcess> = {}): Host {
  const host = rig();
  host.put(...pane(FIRST, 10, { command: "other-user-dd", unread: true, ...over }), ...pane(SECOND, 20, { command: "ugrep -rli foresay ." }));
  return host;
}

test("HEY-460: a disk hold with an unread process at work names no run and stops nothing, however long it lasts, and says why", async () => {
  const host = hiddenA();
  await host.looks(12 * MINUTE_LOOKS, () => { spend(host, 13, 100); move(host, 23, MB); }, IO_FULL);
  assert.deepEqual(host.sent, []);
  assert.equal(host.signals()[0].key, null);
  assert.equal(reasonOf(host), "io full held 1 start for 11 min, and the board may not read what 1 process of HEY-1 did: nothing is stopped");
  assert.equal(host.signals()[0].act, "the board stops nothing; look at what runs on the host");
});

test("HEY-460: several unread processes are counted and their runs named once each, in order of name", async () => {
  const host = hiddenA();
  host.put(proc({ pid: 24, ppid: 22, unit: SECOND, unread: true }), proc({ pid: 14, ppid: 12, unit: FIRST, unread: true }));
  host.state.held = 2;
  await host.looks(5 * MINUTE_LOOKS + 1, () => { for (const pid of [24, 14, 13]) spend(host, pid, 1); }, IO_FULL);
  assert.equal(reasonOf(host), "io full held 2 starts for 5 min, and the board may not read what 3 processes of HEY-1, HEY-2 did: nothing is stopped");
});

test("HEY-460: an idle unread process does not hold the watch back: the other run's reader is named at 5 minutes and stopped at 10", async () => {
  const host = hiddenA({ cpuTicks: 500 });
  await host.looks(5 * MINUTE_LOOKS + 1, () => move(host, 23, MB), IO_FULL);
  assert.equal(host.signals()[0].key, "HEY-2");
  await host.looks(5 * MINUTE_LOOKS, () => move(host, 23, MB), IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 23"]);
});

test("HEY-460: when the unread process ends, the run is named and its reader stopped at the next look", async () => {
  const host = hiddenA();
  await host.looks(10 * MINUTE_LOOKS + 1, () => { spend(host, 13, 100); move(host, 23, MB); }, IO_FULL);
  assert.deepEqual(host.sent, []);
  host.table.delete(13);
  await host.looks(1, () => move(host, 23, MB), IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 23"]);
});

test("HEY-460: an unread process that only waits while its reaped children's ticks rise is at work", async () => {
  const host = hiddenA({ cpuTicks: 500 });
  await host.looks(11 * MINUTE_LOOKS, () => { set(host, 13, { reapedTicks: present(host.table.get(13), "the process with pid 13").reapedTicks + 10 }); move(host, 23, MB); }, IO_FULL);
  assert.deepEqual(host.sent, []);
  assert.match(reasonOf(host), /may not read what 1 process of HEY-1 did/);
});

test("HEY-460: an unread process born during the hold is at work from its first tick", async () => {
  const host = rig();
  host.put(...pane(SECOND, 20));
  await host.looks(1, () => {}, IO_FULL);
  host.put(proc({ pid: 24, ppid: 22, unit: SECOND, unread: true, cpuTicks: 1 }));
  await host.looks(5 * MINUTE_LOOKS, () => move(host, 23, MB), IO_FULL);
  assert.match(reasonOf(host), /may not read what 1 process of HEY-2 did/);
});

test("HEY-460: an idle unread process older than the last look, as of a thawed run, is not taken for one born during the hold", async () => {
  const host = rig();
  host.put(...pane(SECOND, 20));
  await host.looks(1, () => {}, IO_FULL);
  host.put(proc({ pid: 14, ppid: 12, unit: FIRST, started: 5, unread: true, cpuTicks: 500 }));
  await host.looks(10 * MINUTE_LOOKS, () => move(host, 23, MB), IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 23"]);
});

test("HEY-460: after a stop the clocks start again, so an unread process that has been idle since does not count", async () => {
  const host = hiddenA({ cpuTicks: 0 });
  await host.looks(1, () => {}, IO_FULL);
  spend(host, 13, 5);
  await host.looks(10 * MINUTE_LOOKS, () => move(host, 23, MB), IO_FULL);
  assert.deepEqual(host.sent, [], "it worked since the hold began");
  const worked = present(host.table.get(13), "the process with pid 13");
  host.table.delete(13);
  await host.looks(1, () => move(host, 23, MB), IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 23"]);
  host.put(worked);
  await host.looks(5 * MINUTE_LOOKS + 1, () => move(host, 23, MB), IO_FULL);
  assert.equal(host.signals()[0].key, "HEY-2");
});

test("HEY-460: a process unread at first and then readable adds nothing at that look, and only what it moves afterwards", async () => {
  const host = hiddenA();
  host.table.delete(13);
  await host.looks(1, () => {}, IO_FULL);
  host.put(proc({ pid: 13, ppid: 12, unit: FIRST, unread: true }));
  await host.looks(5 * MINUTE_LOOKS - 1, () => move(host, 23, MB), IO_FULL);
  set(host, 13, { unread: undefined, diskBytes: 50 * GB });
  await host.looks(1, () => {}, IO_FULL);
  assert.equal(host.signals()[0].key, "HEY-2");
  await host.looks(1, () => move(host, 13, GB), IO_FULL);
  assert.equal(host.signals()[0].key, "HEY-1");
  assert.match(reasonOf(host), /moved 1\.0 GB/);
});

for (const [refused, hide] of [["io", (host: Host) => set(host, 13, { unread: true, diskBytes: 0 })], ["stat", (host: Host) => hideStat(host)]] as const) {
  test(`HEY-460: a process read, refused its ${refused} and read again adds the difference from its last reading`, async () => {
    const host = hiddenA({ unread: undefined, diskBytes: 5 * GB });
    await host.looks(1, () => {}, IO_FULL);
    const before = present(host.table.get(13), "the process with pid 13");
    hide(host);
    await host.looks(5 * MINUTE_LOOKS - 1, () => move(host, 23, MB), IO_FULL);
    host.put({ ...before, diskBytes: 8 * GB });
    await host.looks(1, () => {}, IO_FULL);
    assert.equal(host.signals()[0].key, "HEY-1");
    assert.match(reasonOf(host), /moved 3\.0 GB/);
  });
}

test("HEY-460: what a child moved before it ended is not counted again on a parent that was unread when it reaped it", async () => {
  const host = hiddenA({ unread: undefined });
  set(host, 13, { diskBytes: 9 * GB });
  await host.looks(1, () => {}, IO_FULL);
  set(host, 12, { unread: true });
  host.table.delete(13);
  await host.looks(1, () => {}, IO_FULL);
  set(host, 12, { unread: undefined, diskBytes: 9 * GB });
  await host.looks(5 * MINUTE_LOOKS - 1, () => move(host, 23, MB), IO_FULL);
  assert.equal(host.signals()[0].key, "HEY-2");
  await host.looks(1, () => move(host, 12, GB), IO_FULL);
  assert.match(reasonOf(host), /\(pid 12\) moved 1\.0 GB/, "the 9 GB its child had moved is taken off once, not again");
});

test("HEY-460: a process only ever seen with its stat refused takes its first reading as its baseline, of its bytes and of its ticks", async () => {
  const host = hiddenA({ unread: undefined });
  const readable = present(host.table.get(13), "the process with pid 13");
  hideStat(host);
  await host.looks(2, () => {}, IO_FULL);
  host.put({ ...readable, diskBytes: 50 * GB, cpuTicks: 500 });
  await host.looks(5 * MINUTE_LOOKS, () => move(host, 23, MB), IO_FULL);
  assert.equal(host.signals()[0].key, "HEY-2");
  set(host, 13, { unread: true });
  await host.looks(5 * MINUTE_LOOKS, () => move(host, 23, MB), IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 23"], "it has been idle since it was first read");
});

test("HEY-460: an unread wrapper above a stopped command is not what is stopped next", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { unread: true }), proc({ pid: 14, ppid: 13, unit: FIRST, command: "dd" }));
  await host.looks(10 * MINUTE_LOOKS + 1, () => move(host, 14, 300 * MB), IO_FULL);
  host.table.delete(14);
  host.put(proc({ pid: 15, ppid: 13, unit: FIRST, command: "dd again" }));
  await host.looks(11 * MINUTE_LOOKS, () => move(host, 15, 300 * MB), IO_FULL);
  assert.deepEqual(host.sent.filter((each) => each.startsWith("SIGTERM")), ["SIGTERM 14", "SIGTERM 12", "SIGTERM 13", "SIGTERM 15"], "the tool's shell with what runs below it, not the wrapper first");
});

test("HEY-460: a CPU hold counts an unread process's ticks, names its run, and stops neither it nor a lighter command of that run", async () => {
  const host = hiddenA();
  host.put(proc({ pid: 14, ppid: 12, unit: FIRST, command: "lighter" }));
  await host.looks(11 * MINUTE_LOOKS, () => { spend(host, 13, 100); spend(host, 14, 10); }, CPU_SOME);
  assert.deepEqual(host.sent, []);
  assert.equal(host.signals()[0].key, "HEY-1");
  assert.match(reasonOf(host), /^HEY-1 caused it \([\d.]+ CPU min in 10 min while cpu some held 1 start\), and no command of it runs that may be stopped$/);
});

test("HEY-460: a readable shell whose successive children are unread is stopped as a loop", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { unread: true }));
  let nth = 0;
  await host.looks(10 * MINUTE_LOOKS + 1, () => {
    host.table.delete(100 + nth);
    nth += 1;
    host.put(proc({ pid: 100 + nth, ppid: 12, unit: FIRST, unread: true, cpuTicks: 300 }));
  }, CPU_SOME);
  assert.equal(host.sent[0], "SIGTERM 12");
});

test("HEY-460: an unread wrapper is never stopped as a loop", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { unread: true }));
  let nth = 0;
  await host.looks(11 * MINUTE_LOOKS, () => {
    host.table.delete(100 + nth);
    nth += 1;
    host.put(proc({ pid: 100 + nth, ppid: 13, unit: FIRST, cpuTicks: 300 }));
    host.table.delete(100 + nth - 1);
  }, CPU_SOME);
  assert.ok(!host.sent.includes("SIGTERM 13"), host.sent.join(", "));
});

test("HEY-460: a CPU hold with a process whose stat is refused stops nothing and says why", async () => {
  const host = hiddenA();
  hideStat(host);
  await host.looks(11 * MINUTE_LOOKS, () => spend(host, 23, 100), CPU_SOME);
  assert.deepEqual(host.sent, []);
  assert.equal(host.signals()[0].key, null);
  assert.equal(reasonOf(host), "cpu some held 1 start for 10 min, and the board may not read what 1 process of HEY-1 did: nothing is stopped");
});

test("HEY-460: a readable command below an unread wrapper is not guarded, and is stopped when it is the cause", async () => {
  const host = rig();
  host.put(...pane(FIRST, 10, { unread: true }), proc({ pid: 14, ppid: 13, unit: FIRST, command: "dd" }));
  await host.looks(10 * MINUTE_LOOKS + 1, () => move(host, 14, 300 * MB), IO_FULL);
  assert.deepEqual(host.sent, ["SIGTERM 14"]);
});

/** A read notice over `table`, whose disks have moved what the processes and `outside` read. */
function noticeOver(table: Map<number, RunProcess>) {
  const told: string[] = [];
  let disk = 0;
  let at = 0;
  const notice = new ReadNotice({ processes: async () => table.values().toArray(), startOf: async () => null, endedChildren: async () => [], hostDisk: async () => ({ read: disk, written: 0 }), frozen: () => [], tell: (unit) => void told.push(unit), log: () => {} }, { noticeAfterMs: 20_000, ioFullAtLeast: 10, quietLooks: 3 });
  const grow = (pid: number, bytes: number): void => {
    const each = present(table.get(pid), "the process the grower names");
    table.set(pid, { ...each, readBytes: each.readBytes + bytes });
    disk += bytes;
  };
  const look = async (read: Readonly<Record<number, number>> = {}): Promise<void> => {
    for (const [pid, bytes] of Object.entries(read)) grow(Number(pid), bytes);
    await notice.onSample(hostSample({ at: (at += LOOK_MS), scopes: [FIRST, SECOND].map((unit) => scopeSample({ unit, scope: `${unit}-1.scope`, bytes: GB })), ...IO_FULL }), []);
  };
  return { told, look };
}

test("HEY-460: with an unread process in one run, the run that reads most of the disk is still told", async () => {
  const table = new Map([...pane(FIRST, 10), ...pane(SECOND, 20, { unread: true })].map((each) => [each.pid, each]));
  const host = noticeOver(table);
  for (let done = 0; done < 5; done += 1) await host.look({ 13: 100 * MB });
  assert.deepEqual(host.told, [FIRST]);
});

test("HEY-460: an unread process that becomes readable gets no run told for its earlier reads", async () => {
  const table = new Map([...pane(FIRST, 10, { unread: true }), ...pane(SECOND, 20)].map((each) => [each.pid, each]));
  const host = noticeOver(table);
  for (let done = 0; done < 4; done += 1) await host.look();
  table.set(13, { ...present(table.get(13), "the process with pid 13"), unread: undefined, readBytes: 50 * GB });
  await host.look({ 23: MB });
  assert.deepEqual(host.told, []);
});
