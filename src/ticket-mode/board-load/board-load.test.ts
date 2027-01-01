/** HEY-274: each minute keeps what the board's threads wrote in it and the longest its loop was held */
import assert from "node:assert/strict";
import { test } from "node:test";

import { BoardLoad, KEPT_MINUTES } from "./board-load.ts";
import type { UsageSeams } from "./usage.types.ts";

/** The text of a process's `io` file that has written `bytes`. */
const ioOf = (bytes: number): string => `read_bytes: 0\nwrite_bytes: ${bytes}\n`;

/** A board's load over a machine whose board has written `host.threads` bytes itself and all of the disk's `host.disk`. */
function measured() {
  const host = { at: 0, threads: 0, disk: 0, readable: true };
  const read = async (path: string): Promise<string> => {
    if (!host.readable) throw new Error("ENOENT");
    if (path === "/proc/diskstats") return ` 8 0 sda 0 0 0 0 0 0 ${host.disk / 512} 0 0 0 0\n`;
    if (path.endsWith("/cgroup")) return "0::/atomaut-instance.service\n";
    if (path.endsWith("cgroup.procs")) return "1\n";
    return ioOf(path.includes("/task/") ? host.threads : host.disk);
  };
  const seams: UsageSeams = { pid: 1, now: () => host.at, list: async (directory) => ([directory === "/sys/block" ? "sda" : "1"]), exists: async () => true, read };
  return { host, load: new BoardLoad(seams) };
}

test("a minute has the bytes the threads wrote since the minute before, not those of programs the board ran", async () => {
  const { host, load } = measured();
  Object.assign(host, { threads: 3000, disk: 512_000_000 });
  await load.look();
  load.endMinute({ at: 60_000, maxMs: 140 });
  host.threads = 5000;
  await load.look();
  load.endMinute({ at: 120_000, maxMs: 7 });
  assert.deepEqual(load.view().minutes, [{ endedAt: 60_000, writtenBytes: 3000, blockMs: 140 }, { endedAt: 120_000, writtenBytes: 2000, blockMs: 7 }]);
});

test("a thread that ended takes its count with it, and the minute reads none rather than less", async () => {
  const { host, load } = measured();
  host.threads = 5000;
  await load.look();
  load.endMinute({ at: 1, maxMs: 0 });
  host.threads = 4000;
  await load.look();
  load.endMinute({ at: 2, maxMs: 0 });
  assert.equal(load.view().minutes.at(-1)?.writtenBytes, 0);
});

test("the last five minutes are kept, and a host that cannot be read has the loop's figure alone", async () => {
  const { host, load } = measured();
  host.readable = false;
  assert.deepEqual(await load.look(), []);
  for (let minute = 1; minute <= KEPT_MINUTES + 1; minute += 1) load.endMinute({ at: minute, maxMs: minute });
  assert.deepEqual(load.view().minutes.map(({ endedAt }) => endedAt), [2, 3, 4, 5, 6]);
  assert.deepEqual(load.view().minutes[0], { endedAt: 2, writtenBytes: null, blockMs: 2 });
});

test("a look says that the board causes a disk stall, and a stall that is noted keeps its share", async () => {
  const { host, load } = measured();
  await load.look();
  Object.assign(host, { at: 5000, disk: 51_200_000 });
  assert.deepEqual(await load.look(), ["io"]);
  load.noteSetAside(["io", "load"], 5000);
  assert.deepEqual(load.view().ownStalls, [{ at: 5000, on: "io", share: 1 }]);
});

test("HEY-677: the view says the processor time of the board's service as last read, and nothing where it cannot be", async () => {
  const { host, load } = measured();
  await load.look();
  assert.equal("serviceCpuUsec" in load.view(), false);
  const files = [["cpu.stat", "usage_usec 4200\n"], ["/cgroup", "0::/atomaut-instance.service\n"]];
  const seams: UsageSeams = { pid: 1, now: () => host.at, list: async () => [], exists: async () => true,
    read: async (path) => files.find(([end]) => path.endsWith(end))?.[1] ?? "cpu  1 1 1 1 1 1 1\n" };
  const readable = new BoardLoad(seams);
  await readable.look();
  assert.equal(readable.view().serviceCpuUsec, 4200);
});
