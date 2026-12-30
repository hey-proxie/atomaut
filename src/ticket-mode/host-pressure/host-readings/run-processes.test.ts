/** HEY-159: the processes of each run, from the cgroup.procs of its scopes and the /proc files of each pid */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { hostDiskBytes } from "./host-disk.ts";
import { liveProcSeams, parseIo, parseStat, readRunProcesses, startTimeOf } from "./run-processes.ts";
import type { StatFields } from "./run-processes.types.ts";

/**
 * A `/proc/<pid>/stat` line: the name `comm`, the parent, utime 7 and stime 3 ticks, cutime 4 and cstime 1, and the start time. Fields 4 to 52 are filled so the counting from the closing parenthesis is checked.
 *
 * @param process the process: its `pid`, its `comm` name, its `ppid` and its `started` time
 * @param process.pid the pid
 * @param process.comm the name
 * @param process.ppid the parent's pid
 * @param process.started the start time
 */
const statLine = ({ pid, comm, ppid, started }: Readonly<StatFields>): string => {
  const fields = Array.from({ length: 49 }, () => "0");
  fields[0] = "S";
  fields[1] = String(ppid);
  fields[11] = "7";
  fields[12] = "3";
  fields[13] = "4";
  fields[14] = "1";
  fields[19] = String(started);
  return `${pid} (${comm}) ${fields.join(" ")}\n`;
};

const ioText = (read: number, written: number): string => `rchar: 99\nwchar: 99\nsyscr: 1\nsyscw: 1\nread_bytes: ${read}\nwrite_bytes: ${written}\ncancelled_write_bytes: 0\n`;

/**
 * The reads of the fixture's `seams`, with each file of `fails` failing with its code.
 *
 * @param seams the reads of the fixture
 * @param fails the code each `<pid>/<file>` fails with
 */
function failing(seams: ReturnType<typeof fixture>["seams"], fails: Readonly<Record<string, string>>) {
  return {
    ...seams,
    read: async (path: string): Promise<string> => {
      const code = fails[path.slice(seams.procRoot.length + 1)];
      if (code !== undefined) throw Object.assign(new Error(code), { code });
      return seams.read(path);
    },
  };
}

/** A fixture: the slice with a pane scope holding pids 10 and 11 and a child cgroup holding 12, a budget scope holding 40, and a /proc with all but pid 11 (which ended after it was listed). */
function fixture() {
  const root = temporaryDirectory("run-processes-");
  const slice = join(root, "slice");
  const procRoot = join(root, "proc");
  const put = (path: string, text: string): void => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, text); };
  put(join(slice, "agent-org-run-HEY_1-100.scope", "cgroup.procs"), "10\n11\n");
  put(join(slice, "agent-org-run-HEY_1-100.scope", "tool.slice", "cgroup.procs"), "12\n");
  put(join(slice, "agent-org-run-HEY_1-cmd-1700.scope", "cgroup.procs"), "40\n");
  put(join(slice, "agent-org-run-HEY_2-200.scope", "cgroup.procs"), "50\nnot-a-pid\n");
  put(join(procRoot, "10", "stat"), statLine({ pid: 10, comm: "bash", ppid: 1, started: 5000 }));
  put(join(procRoot, "10", "io"), ioText(100, 20));
  put(join(procRoot, "10", "cmdline"), "bash\0-l\0");
  put(join(procRoot, "12", "stat"), statLine({ pid: 12, comm: "my (odd) prog", ppid: 10, started: 5200 }));
  put(join(procRoot, "12", "io"), ioText(1_000_000, 500));
  put(join(procRoot, "12", "cmdline"), "ugrep\0-rli\0foresay\0.\0");
  put(join(procRoot, "40", "stat"), statLine({ pid: 40, comm: "dd", ppid: 10, started: 6000 }));
  put(join(procRoot, "40", "io"), ioText(7, 0));
  put(join(procRoot, "50", "stat"), statLine({ pid: 50, comm: "sleep", ppid: 1, started: 7000 }));
  put(join(procRoot, "50", "io"), "read_bytes: 1\nwrite_bytes: 2\n");
  return { slice, seams: { ...liveProcSeams(), procRoot } };
}

test("HEY-159: a stat line with spaces and parentheses in the command's name is counted from its last closing parenthesis", () => {
  assert.deepEqual(parseStat(statLine({ pid: 12, comm: "my (odd) prog", ppid: 10, started: 5200 })), { comm: "my (odd) prog", ppid: 10, cpuTicks: 10, reapedTicks: 5, started: 5200 });
  assert.equal(parseStat("garbage"), null);
  assert.equal(parseStat("1 (x) S"), null);
});

test("HEY-159: an io file's read and written bytes are the disk figure, and a file without them is unread", () => {
  assert.equal(parseIo(ioText(100, 20)), 120);
  assert.equal(parseIo("rchar: 1\n"), null);
});

test("HEY-159: the processes of each run's scopes are read, nested cgroups included, with the command line, the disk bytes and the CPU ticks", async () => {
  const { slice, seams } = fixture();
  const found = await readRunProcesses(seams, slice, ["agent-org-run-HEY_1-100.scope", "agent-org-run-HEY_1-cmd-1700.scope", "agent-org-run-HEY_2-200.scope"]);
  const byPid = new Map(found.map((each) => [each.pid, each]));
  assert.deepEqual(byPid.keys().toArray().toSorted((a, b) => a - b), [10, 12, 40, 50], "pid 11 ended before it was read, and 'not-a-pid' is no pid");
  assert.deepEqual(byPid.get(12), { pid: 12, ppid: 10, started: 5200, command: "ugrep -rli foresay .", argv: ["ugrep", "-rli", "foresay", "."], diskBytes: 1_000_500, readBytes: 1_000_000, cpuTicks: 10, reapedTicks: 5, scope: "agent-org-run-HEY_1-100.scope", unit: "agent-org-run-HEY_1", budget: false });
  assert.deepEqual(byPid.get(40), { pid: 40, ppid: 10, started: 6000, command: "dd", argv: [], diskBytes: 7, readBytes: 7, cpuTicks: 10, reapedTicks: 5, scope: "agent-org-run-HEY_1-cmd-1700.scope", unit: "agent-org-run-HEY_1", budget: true });
  assert.equal(present(byPid.get(50), "the process with pid 50").command, "sleep", "with no cmdline the name stands in");
  assert.equal(present(byPid.get(50), "the process with pid 50").unit, "agent-org-run-HEY_2");
});

test("HEY-159: a scope that is gone, or is no run's, is left out and nothing rejects", async () => {
  const { slice, seams } = fixture();
  assert.deepEqual(await readRunProcesses(seams, slice, ["agent-org-run-HEY_9-1.scope", "session-3.scope"]), []);
});

test("HEY-159: a process's start time is read again by pid, and is null once it is gone", async () => {
  const { seams } = fixture();
  assert.equal(await startTimeOf(seams, 12), 5200);
  assert.equal(await startTimeOf(seams, 999), null);
});

test("HEY-326: the host's disk figure counts the physical disks of /proc/diskstats alone, and is null on a host that shows none", async () => {
  const stats = " 259 0 nvme0n1 5 0 200 0 5 0 1000 0\n 253 0 dm-0 5 0 200 0 5 0 1000 0\n";
  const seams = { list: async () => ["nvme0n1", "dm-0"], read: async () => stats, exists: async (path: string) => path === "/sys/block/nvme0n1/device" };
  assert.deepEqual(await hostDiskBytes(seams), { read: 200 * 512, written: 1000 * 512 });
  assert.equal(await hostDiskBytes({ ...seams, exists: async () => false }), null);
});

const PANE = "agent-org-run-HEY_1-100.scope";

for (const code of ["EACCES", "EPERM"]) {
  test(`HEY-460: a process whose io is refused (${code}) is returned, marked unread, with its parent, start time, command and CPU ticks`, async () => {
    const { slice, seams } = fixture();
    const found = await readRunProcesses(failing(seams, { "12/io": code }), slice, [PANE]);
    assert.deepEqual(found.find(({ pid }) => pid === 12), { pid: 12, ppid: 10, started: 5200, command: "ugrep -rli foresay .", argv: ["ugrep", "-rli", "foresay", "."], diskBytes: 0, readBytes: 0, cpuTicks: 10, reapedTicks: 5, unread: true, scope: PANE, unit: "agent-org-run-HEY_1", budget: false });
  });
}

test("HEY-460: a zombie, and a process that ended after its io was refused, are not returned", async () => {
  const { slice, seams } = fixture();
  const ended = await readRunProcesses(failing(seams, { "12/io": "EACCES", "12/stat": "ENOENT" }), slice, [PANE]);
  assert.deepEqual(ended.map(({ pid }) => pid), [10]);
  const zombie = { ...seams, read: async (path: string) => (path.endsWith("12/stat") ? "12 (gone) Z 10 0 0" : failing(seams, { "12/io": "EACCES" }).read(path)) };
  const beside = await readRunProcesses(zombie, slice, [PANE]);
  assert.deepEqual(beside.map(({ pid }) => pid), [10]);
});
