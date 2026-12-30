/** HEY-326: 20 s into a pressed disk the run that reads most is told, once, and pressure from outside the runs names none */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { testEach } from "../../../lib/test-each.ts";
import type { DiskBytes } from "../host-readings/host-disk.types.ts";
import type { RunProcess } from "../host-readings/run-processes.types.ts";
import type { HostSample, Sample } from "../sample.types.ts";
import { GB, hostSample, scopeSample, stall } from "../samples.test.support.ts";
import type { SetAside } from "../state.types.ts";
import { ReadNotice } from "./read-notice.ts";
import type { LookOptions, TellEntry } from "./read-notice.types.ts";

const FIRST = "agent-org-run-HEY_1";
const SECOND = "agent-org-run-HEY_2";
const LOOK_MS = 5000;
const MB = 1024 ** 2;
const IO_FULL: Partial<HostSample> = { psi: { memory: stall(), cpu: stall(), io: stall(60, 50) } };


/** A run's pane from pid `first`: its shell, its agent, a tool's shell, and `command` below it, all of the run `unit`. */
const pane = (unit: string, first: number, command: string): RunProcess[] => [
  proc({ pid: first, ppid: 1, unit, command: "bash" }), proc({ pid: first + 1, ppid: first, unit, command: "claude" }), proc({ pid: first + 2, ppid: first + 1, unit, command: "bash -c tool" }),
  proc({ pid: first + 3, ppid: first + 2, unit, command }),
];

/** One process, with `made` naming its pid, its parent, its run's unit and what else differs. */
function proc(made: Pick<RunProcess, "pid" | "ppid" | "unit"> & Partial<RunProcess>): RunProcess {
  return { started: 1000 + made.pid, command: `cmd-${made.pid}`, argv: [], readBytes: 0, diskBytes: 0, cpuTicks: 0, reapedTicks: 0, scope: `${made.unit}-1.scope`, budget: false, ...made };
}

/** A made-up host with two runs, whose readers are pids 13 and 23: what its disks have moved, what was told and logged, and the looks. */
function rig() {
  const table = new Map<number, RunProcess>();
  const told: TellEntry[] = [];
  const noticed: string[] = [];
  const logged: string[] = [];
  const state = { disk: { read: 500 * GB, written: 100 * GB } as DiskBytes | null, frozen: [] as string[], at: 0 };
  const zombies = new Map<number, RunProcess>();
  const notice = new ReadNotice({
    processes: async () => table.values().toArray(),
    startOf: async (pid) => (table.get(pid) ?? zombies.get(pid))?.started ?? null,
    endedChildren: async () => [],
    hostDisk: async () => (state.disk === null ? null : { ...state.disk }),
    frozen: () => state.frozen,
    tell: (unit, text) => void told.push({ unit, text }),
    noticed: (unit) => void noticed.push(unit),
    log: (line) => void logged.push(line),
  }, { noticeAfterMs: 20_000, ioFullAtLeast: 10, quietLooks: 3 });
  const put = (...processes: RunProcess[]): void => { for (const each of processes) table.set(each.pid, each) };
  put(...pane(FIRST, 10, "find /home/agent/repos -name '*.ts'"), ...pane(SECOND, 20, "pnpm test"));
  const loseDisk = (): void => { state.disk = null; };
  const readBy = (pid: number, bytes: number): void => {
    const each = present(table.get(pid), "the process with the given pid");
    table.set(pid, { ...each, readBytes: each.readBytes + bytes });
    if (state.disk !== null) state.disk = { ...state.disk, read: state.disk.read + bytes };
  };
  const readOutside = (bytes: number): void => { if (state.disk !== null) state.disk = { ...state.disk, read: state.disk.read + bytes }; };
  const writeOutside = (bytes: number): void => { if (state.disk !== null) state.disk = { ...state.disk, written: state.disk.written + bytes }; };
  const look = async ({ grow = () => {}, seen = {} }: LookOptions = {}): Promise<void> => {
    grow();
    const sample: Sample = hostSample({ at: (state.at += LOOK_MS), scopes: [FIRST, SECOND].map((unit) => scopeSample({ unit, scope: `${unit}-1.scope`, bytes: GB })), ...(seen.over ?? IO_FULL) });
    await notice.onSample(sample, seen.setAside ?? []);
  };
  const looks = async (count: number, { grow = () => {}, seen = {} }: LookOptions = {}): Promise<void> => {
    for (let done = 0; done < count; done += 1) await look({ grow, seen });
  };
  return { zombies, noticed, table, told, logged, state, put, loseDisk, readBy, readOutside, writeOutside, look, looks };
}

test("HEY-326: the run that reads most is told at 20 s and not before, with its command and pid, and not again while the stretch lasts", async () => {
  const host = rig();
  const grow = (): void => { host.readBy(13, 100 * MB); host.readBy(23, 10 * MB); };
  await host.looks(4, { grow });
  assert.deepEqual(host.told, [], "15 s after the baseline");
  await host.look({ grow });
  assert.deepEqual(host.told, [{ unit: FIRST, text: "The board sees your command `find /home/agent/repos -name '*.ts'` (pid 13) stalling the host's disk: read 0.4 GB in 20 s, 91% of the disk's traffic, and other runs wait on the disk. If this is a search, stop it and search inside your own worktree, or with `git grep` / `git ls-files` in one repository. If it is work your ticket needs, carry on. The board stopped nothing." }]);
  assert.deepEqual(host.logged, ["host pressure: read notice for HEY-1: its command `find /home/agent/repos -name '*.ts'` (pid 13) stalls the disk: read 0.4 GB in 20 s, 91% of the disk's traffic"]);
  await host.looks(40, { grow });
  assert.equal(host.told.length, 1);
  assert.deepEqual(host.noticed, [FIRST], "HEY-440: the record of retro is told of each notice");
});

test("HEY-326: a second run that goes on stalling the disk is told in its turn", async () => {
  const host = rig();
  await host.looks(5, { grow: () => host.readBy(13, 100 * MB) });
  await host.looks(4, { grow: () => host.readBy(23, 100 * MB) });
  assert.deepEqual(host.told.map(({ unit }) => unit), [FIRST, SECOND]);
});

test("HEY-326: a run that starts to read late in a long stretch is told within two spans of 20 s", async () => {
  const host = rig();
  await host.looks(120, { grow: () => host.writeOutside(500 * MB) });
  await host.looks(9, { grow: () => host.readBy(13, 100 * MB) });
  assert.deepEqual(host.told.map(({ unit }) => unit), [FIRST]);
});

test("HEY-326: a run that was told and goes on reading does not hide a second run that reads after it", async () => {
  const host = rig();
  await host.looks(60, { grow: () => host.readBy(13, 100 * MB) });
  await host.looks(9, { grow: () => host.readBy(23, 100 * MB) });
  assert.deepEqual(host.told.map(({ unit }) => unit), [FIRST, SECOND]);
});

test("HEY-326: one quiet look does not end a stretch, and a command told of is not told of again in a later one", async () => {
  const host = rig();
  const grow = (): void => host.readBy(13, 100 * MB);
  await host.looks(3, { grow });
  await host.look({ grow, seen: { over: {} } });
  await host.look({ grow });
  assert.equal(host.told.length, 1, "the 20 s ran through the quiet look");
  await host.looks(3, { grow, seen: { over: {} } });
  await host.looks(20, { grow });
  assert.equal(host.told.length, 1);
});

test("HEY-326: three quiet looks end a stretch: the 20 s start again", async () => {
  const host = rig();
  const grow = (): void => host.readBy(13, 100 * MB);
  await host.looks(4, { grow });
  await host.looks(3, { grow, seen: { over: {} } });
  await host.looks(4, { grow });
  assert.deepEqual(host.told, []);
  await host.look({ grow });
  assert.equal(host.told.length, 1);
});

test("HEY-326: disks that move far more than the runs do name nobody, though one run reads the most of all runs", async () => {
  const host = rig();
  await host.looks(40, { grow: () => { host.readBy(13, 100 * MB); host.readOutside(500 * MB); } });
  assert.deepEqual(host.told, []);
});

testEach<{ name: string; grow: (host: ReturnType<typeof rig>) => void; setAside?: SetAside[]; over?: Partial<HostSample> }>("HEY-326: nobody is told when", [
  { name: "heavy writes from outside the runs", grow: (host) => { host.readBy(13, 10 * MB); host.writeOutside(500 * MB); } },
  { name: "a run that reads under 1 MB/s", grow: (host) => host.readBy(13, 4 * MB) },
  { name: "the host's disks cannot be read", grow: (host) => { host.loseDisk(); host.readBy(13, 100 * MB); } },
  { name: "the stall is set aside as the board's own", grow: (host) => host.readBy(13, 100 * MB), setAside: ["io"] },
  { name: "memory presses", grow: (host) => host.readBy(13, 100 * MB), over: { psi: { memory: stall(30, 5), cpu: stall(), io: stall(60, 50) } } },
  { name: "the look cannot be read", grow: (host) => host.readBy(13, 100 * MB), over: { unavailable: "no psi" } as Partial<HostSample> },
], async ({ grow, setAside, over }) => {
  const host = rig();
  await host.looks(20, { grow: () => grow(host), seen: { over, setAside } });
  assert.deepEqual(host.told, []);
});

test("HEY-326: a frozen run is not told", async () => {
  const host = rig();
  host.state.frozen = [FIRST];
  await host.looks(10, { grow: () => host.readBy(13, 100 * MB) });
  assert.deepEqual(host.told, []);
});

test("HEY-326: a frozen run that read more does not hide the live run that stalls the disk", async () => {
  const host = rig();
  await host.look();
  host.table.set(13, { ...present(host.table.get(13), "the process with pid 13"), readBytes: 500 * MB });
  host.state.frozen = [FIRST];
  await host.looks(4, { grow: () => host.readBy(23, 100 * MB) });
  assert.deepEqual(host.told.map(({ unit }) => unit), [SECOND]);
});

test("HEY-326: what a command read before the stretch is not counted when it ends and its count passes to its parent", async () => {
  const host = rig();
  host.readBy(13, 8 * GB);
  await host.look();
  const ended = present(host.table.get(13), "the process with pid 13");
  host.table.delete(13);
  host.put({ ...present(host.table.get(12), "the parent process with pid 12"), readBytes: ended.readBytes });
  await host.looks(10, { grow: () => host.readOutside(10 * MB) });
  assert.deepEqual(host.told, []);
});

test("HEY-326: reads of commands that ended within the stretch are counted once, and with no command left the run's processes are named", async () => {
  const host = rig();
  await host.look();
  await host.look({ grow: () => host.readBy(13, 100 * MB) });
  const child = present(host.table.get(13), "the process with pid 13");
  host.table.delete(13);
  host.table.delete(12);
  host.put({ ...present(host.table.get(11), "the child process with pid 11"), readBytes: child.readBytes });
  await host.looks(3, { grow: () => host.readOutside(5 * MB) });
  assert.match(host.told[0].text, /^The board sees your run's processes stalling the host's disk: read 0\.1 GB in 20 s, 87% /);
});

test("HEY-326: a command that read little is not named for what the run's other processes read", async () => {
  const host = rig();
  await host.looks(5, { grow: () => { host.readBy(11, 100 * MB); host.readBy(13, 4096); } });
  assert.match(host.told[0].text, /^The board sees your run's processes stalling/);
});

test("HEY-326: a command is named as it reads now, not as it was first seen before it ran another program", async () => {
  const host = rig();
  await host.look();
  host.put({ ...present(host.table.get(13), "the process with pid 13"), command: "rg foresay" });
  await host.looks(4, { grow: () => host.readBy(13, 100 * MB) });
  assert.match(host.told[0].text, /your command `rg foresay` /);
});

const ESCAPE = "\u{1B}";

test("HEY-326: a command of several lines is told on one, with no control character", async () => {
  const host = rig();
  host.put({ ...present(host.table.get(13), "the process with pid 13"), command: `bash -c 'grep -r x\n${ESCAPE} /home'` });
  await host.looks(5, { grow: () => host.readBy(13, 100 * MB) });
  assert.ok(host.told[0].text.includes("`bash -c 'grep -r x /home'`"));
  assert.doesNotMatch(host.told[0].text, /\p{Cc}/u);
});

test("HEY-458: a tool shell that reads most is named by the command it was asked to run, not by its preamble", async () => {
  const host = rig();
  const preamble = `/bin/bash -c source /home/agent/.claude/shell-snapshots/snapshot-bash-1.sh 2>/dev/null || true && ${": # a line of a SessionStart hook\n".repeat(8)}`;
  host.put({ ...present(host.table.get(12), "the parent process with pid 12"), command: `${preamble}shopt -u extglob && eval 'while read -r f; do\n  cat "$f"; echo '"'"'done'"'"'; done' < /dev/null && pwd -P >| /tmp/claude-cwd` });
  host.table.delete(13);
  await host.looks(5, { grow: () => host.readBy(12, 100 * MB) });
  const asked = `\`while read -r f; do cat "$f"; echo 'done'; done\` (pid 12)`;
  for (const line of [host.told[0].text, host.logged[0]]) {
    assert.ok(line.includes(asked), line);
    assert.doesNotMatch(line, /shell-snapshots/);
  }
});

test("HEY-479: the notice blames no thawed run for what an ended child read before the stretch", async () => {
  const host = rig();
  host.readBy(13, 8 * GB);
  await host.look();
  host.state.frozen = [FIRST];
  const ended = present(host.table.get(13), "the process with pid 13");
  host.table.delete(13);
  await host.looks(6, { grow: () => host.readOutside(10 * MB) });
  host.put({ ...present(host.table.get(12), "the parent process with pid 12"), readBytes: ended.readBytes });
  await host.looks(2, { grow: () => host.readOutside(10 * MB) });
  host.state.frozen = [];
  await host.looks(6, { grow: () => host.readOutside(10 * MB) });
  assert.deepEqual(host.told, []);
});

test("HEY-479: what is owed carries over the notice's 20-second baseline", async () => {
  const host = rig();
  host.readBy(13, 8 * GB);
  await host.look();
  const ended = present(host.table.get(13), "the process with pid 13");
  host.zombies.set(13, ended);
  host.table.delete(13);
  await host.looks(10, { grow: () => host.readOutside(10 * MB) });
  host.zombies.delete(13);
  host.put({ ...present(host.table.get(12), "the parent process with pid 12"), readBytes: ended.readBytes });
  await host.looks(10, { grow: () => host.readOutside(10 * MB) });
  assert.deepEqual(host.told, []);
});

test("HEY-479: what a process read while it could not be read is not counted after the next baseline", async () => {
  const host = rig();
  await host.look();
  const set = (over: Partial<RunProcess>): void => void host.table.set(13, { ...present(host.table.get(13), "the process with pid 13"), ...over });
  set({ unread: true });
  await host.looks(6, { grow: () => host.readOutside(10 * MB) });
  set({ unread: undefined, readBytes: 50 * GB });
  await host.looks(6, { grow: () => host.readOutside(10 * MB) });
  assert.deepEqual(host.told, []);
});
