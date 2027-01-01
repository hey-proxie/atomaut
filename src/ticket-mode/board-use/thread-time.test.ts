/** HEY-677: the board's threads' processor time is added up by kind, and a thread that ended keeps what it had used */
import assert from "node:assert/strict";
import { test } from "node:test";

import { threadTimes } from "./thread-time.ts";

/** A `stat` line of a thread called `name` that started at `started` and has used `user` and `system` ticks. */
const statOf = (name: string, [user, system]: [number, number], started = 7): string =>
  `1 (${name}) S 1 1 1 0 -1 0 0 0 0 0 ${user} ${system} 0 0 20 0 9 0 ${started} 0 0`;

/** A board of pid 10 whose threads are `tasks`: each one's id and `stat` text. */
function made() {
  const tasks = new Map<string, string>();
  const times = threadTimes({ pid: 10, list: async () => {
    if (tasks.has("list")) throw new Error("EMFILE");
    return tasks.keys().toArray();
  }, read: async (path) => {
    const text = tasks.get(path.split("/").at(-2) ?? "");
    if (text === undefined || text === "") throw new Error("ENOENT");
    return text;
  } });
  return { tasks, times };
}

test("each thread is counted under its kind, the board's own pid as the main one", async () => {
  const { tasks, times } = made();
  tasks.set("10", statOf("MainThread", [150, 50]));
  tasks.set("11", statOf("V8Worker", [10, 0]));
  tasks.set("12", statOf("DelayedTaskSche", [0, 5]));
  tasks.set("13", statOf("libuv-worker", [20, 0]));
  tasks.set("14", statOf("WorkerThread", [30, 0]));
  tasks.set("15", statOf("v8:ProfEvntProc", [40, 0]));
  tasks.set("16", statOf("a (b) c", [50, 0]));
  tasks.set("17", "");
  await times.look();
  assert.deepEqual(times.seconds(), { main: 2, v8: 0.15, libuv: 0.2, worker: 0.3, profiler: 0.4, other: 0.5 });
});

test("a second look adds what was used since, keeps an ended thread's time, and takes an id used again as a new thread", async () => {
  const { tasks, times } = made();
  tasks.set("11", statOf("WorkerThread", [100, 0]));
  tasks.set("12", statOf("libuv-worker", [100, 0]));
  await times.look();
  tasks.delete("11");
  tasks.set("12", statOf("libuv-worker", [30, 0], 99));
  await times.look();
  assert.deepEqual(times.seconds(), { worker: 1, libuv: 1.3 });
});

test("a listing or a thread that cannot be read once is not counted a second time when it is read again", async () => {
  const { tasks, times } = made();
  tasks.set("11", statOf("WorkerThread", [100, 0]));
  await times.look();
  tasks.set("11", "");
  await times.look();
  tasks.clear();
  tasks.set("list", "broken");
  await times.look();
  tasks.clear();
  tasks.set("11", statOf("WorkerThread", [150, 0]));
  await times.look();
  assert.deepEqual(times.seconds(), { worker: 1.5 });
});

test("a look asked for while one is under way reads nothing, so an older reading never follows a newer one", async () => {
  const { tasks, times } = made();
  tasks.set("11", statOf("WorkerThread", [100, 0]));
  const first = times.look();
  await times.look();
  assert.deepEqual(times.seconds(), {});
  await first;
  assert.deepEqual(times.seconds(), { worker: 1 });
});

test("where the threads cannot be listed there is no figure", async () => {
  const times = threadTimes({ pid: 1, list: async () => { throw new Error("ENOENT"); }, read: async () => "" });
  await times.look();
  assert.deepEqual(times.seconds(), {});
});
