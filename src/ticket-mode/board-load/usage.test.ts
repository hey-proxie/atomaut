// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the counters are made up; nothing is spawned
/** HEY-274: the board's counters are read apart from its ended programs' and beside the whole disks' and the host's, and what cannot be read is null */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { diskTotals } from "../host-pressure/host-disk.ts";
import { busyUsec, readUsage } from "./usage.ts";
import type { UsageSeams } from "./usage.types.ts";

const io = (read: number, written: number): string => `rchar: 9\nwchar: 9\nread_bytes: ${read}\nwrite_bytes: ${written}\ncancelled_write_bytes: 0\n`;

const DISKSTATS = ` 259       0 nvme0n1 10 0 200 5 10 0 1000 5 0 5 10 0 0 0 0 0 0
 259       1 nvme0n1p1 10 0 200 5 10 0 1000 5 0 5 10 0 0 0 0 0 0
 252       0 dm-0 10 0 200 5 10 0 1000 5 0 5 10 0 0 0 0 0 0
   8       0 sda 1 0 2 5 1 0 4 5 0 5 10 0 0 0 0 0 0
`;

const FILES: Readonly<Record<string, string>> = {
  "/proc/7/io": io(100, 5_000),
  "/proc/21/io": io(1, 700),
  "/sys/fs/cgroup/user.slice/app.slice/atomaut-instance.service/cgroup.procs": "7\n21\n22\n",
  "/proc/7/task/7/io": io(0, 300),
  "/proc/7/task/8/io": io(0, 20),
  "/proc/7/cgroup": "0::/user.slice/app.slice/atomaut-instance.service\n",
  "/proc/diskstats": DISKSTATS,
  "/proc/stat": "cpu  100 20 30 9000 400 5 6 70 0 0\ncpu0 1 1 1 1 1 1 1 1 0 0\n",
  "/sys/fs/cgroup/user.slice/app.slice/atomaut-instance.service/cpu.stat": "usage_usec 4200\nuser_usec 4000\n",
};

/** A machine of `files`, with one thread that ended before it was read, and a real disk behind two of its four block devices. */
const machine = (files: Readonly<Record<string, string>> = FILES): UsageSeams => ({
  pid: 7,
  now: () => 1_000,
  list: async (directory) => (directory === "/sys/block" ? ["dm-0", "loop0", "nvme0n1", "sda"] : ["7", "8", "9"]),
  exists: async (path) => ["/sys/block/nvme0n1/device", "/sys/block/sda/device"].includes(path),
  read: async (path) => files[path] ?? Promise.reject(new Error(`ENOENT: ${path}`)),
});

test("the board's process, its threads alone, the whole disks and the CPU of the service and the host are read", async () => {
  assert.deepEqual(await readUsage(machine()), {
    at: 1_000,
    disk: { board: { read: 101, written: 5_700 }, host: { read: 202 * 512, written: 1_004 * 512 } },
    threadsWritten: 320,
    cpu: { boardUsec: 4_200, hostUsec: 161 * 10_000 },
  });
});

test("a host with none of these files, as macOS is, reads as null and does not reject", async () => {
  assert.deepEqual(await readUsage(machine({})), { at: 1_000, disk: null, threadsWritten: null, cpu: null });
});

test("a program the board ran leaves the service's bytes as they were when it ends", async () => {
  const running = await readUsage(machine());
  const ended = await readUsage(machine({ ...FILES, "/proc/21/io": "", "/proc/7/io": io(101, 5_700) }));
  assert.deepEqual(ended.disk?.board, running.disk?.board);
});

testEach("the share of a board that is not run as its service is not known: its cgroup holds other programs", [
  { name: "a shell's session", cgroup: "/user.slice/session-1.scope" },
  { name: "a pane of herdr's service", cgroup: "/user.slice/app.slice/atomaut-herdr.service" },
], async ({ cgroup }) => {
  const { cpu, disk } = await readUsage(machine({ ...FILES, "/proc/7/cgroup": `0::${cgroup}\n` }));
  assert.deepEqual([cpu, disk], [null, null]);
});

test("a partition and an encrypted volume are not counted beside their disk", () => {
  assert.deepEqual(diskTotals(DISKSTATS, ["nvme0n1"]), { read: 200 * 512, written: 1_000 * 512 });
});

test("a /proc/stat of another shape gives no CPU time", () => {
  assert.equal(busyUsec("intr 5\n"), null);
});
