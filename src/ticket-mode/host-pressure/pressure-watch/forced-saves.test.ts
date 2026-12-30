/** HEY-487: the threads that wait for a forced save are counted by program and run while the disk is pressed, over a made-up `/proc` */
import assert from "node:assert/strict";
import { userInfo } from "node:os";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { testEach } from "../../../lib/test-each.ts";
import { hostSample } from "../samples.test.support.ts";
import { ForcedSaves, liveForcedSaveSeams } from "./forced-saves.ts";
import type { CountedSaves, ForcedSaveSeams, MadeUpProcess } from "./forced-saves.types.ts";

const UID = 1000;
const WAIT = "jbd2_log_wait_commit";
const IDLE = "0";
const scopeOf = (unit: string): string => `0::/user.slice/agent-org-runs.slice/${unit}-1798364531626.scope\n`;

const BROWSER = (ticket: number, waiting: number): MadeUpProcess => ({ comm: "chrome-headless", cgroup: scopeOf(`agent-org-run-A11_${ticket}`), threads: Array.from({ length: waiting }, () => WAIT) });

/** A `/proc` of `processes` by pid, whose `wchan` reads fail with `refused` when given; `counted` notes each listing of the root. */
function madeUp(processes: Readonly<Record<string, MadeUpProcess>>, refused?: string) {
  const counted = { scans: 0, open: 0, mostOpen: 0 };
  const processAt = (path: string): MadeUpProcess => processes[path.split("/", 3)[2]];
  const seams: ForcedSaveSeams = {
    procRoot: "/proc", uid: UID,
    list: async (directory) => {
      if (directory !== "/proc") {
        assert.match(directory, /^\/proc\/\d+\/task$/);
        return processAt(directory).threads.map((_, index) => String(index));
      }
      counted.scans += 1;
      return [...Object.keys(processes), "self", "meminfo"];
    },
    ownerOf: async (path) => processAt(path).uid ?? UID,
    read: async (path) => {
      const [file, thread] = [present(path.split("/").at(-1), "the file name ending the path"), Number(path.split("/").at(-2))];
      if (file === "comm") return `${processAt(path).comm}\n`;
      if (file === "cgroup") return processAt(path).cgroup;
      if (file === "cmdline") return processAt(path).cmdline ?? "";
      counted.mostOpen = Math.max(counted.mostOpen, ++counted.open);
      await Promise.resolve();
      counted.open -= 1;
      if (refused !== undefined) throw missing(refused);
      return processAt(path).threads[thread];
    },
  };
  return { seams, counted };
}

function missing(code: string): Error {
  return Object.assign(new Error(code), { code });
}

const pressed = (at: number, full = 10) => hostSample({ at, psi: { ...hostSample().psi, io: { some: { avg10: full, avg60: 0 }, full: { avg10: full, avg60: 0 } } } });

const waitingOf = (saves: ForcedSaves): number => (saves.read() as CountedSaves).waiting;

async function scanned(seams: ForcedSaveSeams, ...at: number[]) {
  const saves = new ForcedSaves(seams);
  const looks = at.length === 0 ? [0] : at;
  for (const each of looks) await saves.onSample(pressed(each));
  return saves;
}

test("a pressed disk names each program's waiting threads by run, the most first, and leaves the other threads and users out", async () => {
  const { seams } = madeUp({
    10: BROWSER(1042, 16), 11: { ...BROWSER(1052, 40), threads: [...BROWSER(1052, 40).threads, IDLE] }, 12: BROWSER(1052, 1),
    13: { comm: "postgres", cgroup: "0::/system.slice/postgresql.service\n", threads: [WAIT, IDLE] },
    14: { comm: "idle", cgroup: scopeOf("agent-org-run-A11_7"), threads: [IDLE] },
    15: { ...BROWSER(9, 30), uid: 0 },
  });
  const saves = await scanned(seams);
  assert.deepEqual(saves.read(), { waiting: 58, programs: [
    { program: "chrome-headless", threads: 57, runs: [{ run: "A11-1052", threads: 41 }, { run: "A11-1042", threads: 16 }] },
    { program: "postgres", threads: 1, runs: [{ run: null, threads: 1 }] },
  ] });
});

testEach("a disk below the mark is not scanned and says nothing", [
  { name: "calm", sample: pressed(0, 9.9) },
  { name: "unread", sample: { at: 0, unavailable: "no PSI", cores: 4, freeBytes: 1 } },
], async ({ sample }) => {
  const { seams, counted } = madeUp({ 10: BROWSER(1, 3) });
  const saves = new ForcedSaves(seams);
  await saves.onSample(sample);
  assert.deepEqual([counted.scans, saves.read()], [0, undefined]);
});

test("a calm look ends the line, and the scans older than a minute are forgotten", async () => {
  const { seams } = madeUp({ 10: BROWSER(1, 2) });
  const saves = await scanned(seams, 0, 5000);
  assert.equal(waitingOf(saves), 4);
  await saves.onSample(pressed(10_000, 0));
  assert.equal(saves.read(), undefined);
  await saves.onSample(pressed(60_000));
  assert.equal(waitingOf(saves), 4, "the look at 0 s is a minute old");
});

test("a look that comes while a scan runs starts no second one", async () => {
  const { seams, counted } = madeUp({ 10: BROWSER(1, 2) });
  const saves = new ForcedSaves(seams);
  const first = saves.onSample(pressed(0));
  await saves.onSample(pressed(5000));
  assert.equal(saves.read(), undefined, "no scan has ended yet");
  await first;
  assert.equal(counted.scans, 1);
  await saves.onSample(pressed(10_000));
  assert.equal(counted.scans, 2);
});

test("a host's threads are read a few at a time", async () => {
  const { seams, counted } = madeUp({ 10: BROWSER(1, 100) });
  const saves = await scanned(seams);
  assert.equal(waitingOf(saves), 100);
  assert.equal(counted.mostOpen, 32);
});

test("no thread seen waiting is said as such", async () => {
  const { seams } = madeUp({ 10: { comm: "node", cgroup: "0::/a.service\n", threads: [IDLE] } });
  const saves = await scanned(seams);
  assert.deepEqual(saves.read(), { waiting: 0, programs: [] });
});

testEach("a wchan that cannot be read says why, and a thread that ended is no refusal", [
  { name: "refused", code: "EACCES", read: { unreadable: "EACCES" } },
  { name: "ended", code: "ENOENT", read: { waiting: 0, programs: [] } },
  { name: "ended, by ESRCH", code: "ESRCH", read: { waiting: 0, programs: [] } },
], async ({ code, read }) => {
  const { seams } = madeUp({ 10: BROWSER(1, 2) }, code);
  const saves = await scanned(seams);
  assert.deepEqual(saves.read(), read);
});

test("one refused thread among read ones hides nothing", async () => {
  const { seams } = madeUp({ 10: BROWSER(1, 2) });
  const read = seams.read;
  const saves = await scanned({ ...seams, read: async (path) => {
    if (path.endsWith("/0/wchan")) throw missing("EPERM");
    return read(path);
  } });
  assert.equal(waitingOf(saves), 1);
});

testEach("a process of the board's user whose threads cannot be listed is not passed over as waiting for nothing", [
  { name: "its threads refused", refuses: "list", code: "EACCES", read: { unreadable: "EACCES" } },
  { name: "its owner refused", refuses: "ownerOf", code: "EPERM", read: { unreadable: "EPERM" } },
  { name: "it ended before its threads were listed", refuses: "list", code: "ENOENT", read: { waiting: 0, programs: [] } },
], async ({ refuses, code, read }) => {
  const { seams } = madeUp({ 10: BROWSER(1, 2), 11: { comm: "node", cgroup: "0::/a.service\n", threads: [IDLE] } });
  const { list, ownerOf } = seams;
  const failOn = (path: string): void => {
    if (path.startsWith("/proc/10")) throw missing(code);
  };
  const saves = await scanned({ ...seams,
    list: async (directory) => {
      if (refuses === "list") failOn(directory);
      return list(directory);
    },
    ownerOf: async (path) => {
      if (refuses === "ownerOf") failOn(path);
      return ownerOf(path);
    } });
  assert.deepEqual(saves.read(), read);
});

test("a /proc that cannot be listed says why", async () => {
  const { seams } = madeUp({});
  const saves = await scanned({ ...seams, list: async () => {
    throw missing("EACCES");
  } });
  assert.deepEqual(saves.read(), { unreadable: "EACCES" });
});

test("a process that ends while it is named is kept, as a program that ended and in no run", async () => {
  const { seams } = madeUp({ 10: BROWSER(1, 2) });
  const read = seams.read;
  const saves = await scanned({ ...seams, read: async (path) => {
    if (path.endsWith("wchan")) return read(path);
    throw missing("ENOENT");
  } });
  assert.deepEqual(saves.read(), { waiting: 2, programs: [{ program: "a program that ended", threads: 2, runs: [{ run: null, threads: 2 }] }] });
});

testEach("a Node program, whose main thread is renamed, is named by the file it was started as", [
  { name: "started by its path", cmdline: "/usr/bin/node\0server.ts\0", program: "node" },
  { name: "with no command line", cmdline: "", program: "MainThread" },
], async ({ cmdline, program }) => {
  const { seams } = madeUp({ 10: { comm: "MainThread", cgroup: "0::/a.service\n", threads: [WAIT], cmdline } });
  const saves = await scanned(seams);
  assert.deepEqual(saves.read(), { waiting: 1, programs: [{ program, threads: 1, runs: [{ run: null, threads: 1 }] }] });
});

test("waiting threads that one scan saw are told although another scan could not read", async () => {
  const { seams } = madeUp({ 10: BROWSER(1, 2) });
  const { list } = seams;
  let isRefused = true;
  const saves = new ForcedSaves({ ...seams, list: async (directory) => {
    if (isRefused) throw missing("EACCES");
    return list(directory);
  } });
  await saves.onSample(pressed(0));
  isRefused = false;
  await saves.onSample(pressed(5000));
  assert.equal(waitingOf(saves), 2);
});

test("a failure with no code is said in its own words", async () => {
  const { seams } = madeUp({});
  const saves = await scanned({ ...seams, list: async () => {
    throw new Error("boom");
  } });
  assert.deepEqual(saves.read(), { unreadable: "Error: boom" });
});

test("the live seams read this process as its own user's", { skip: process.platform !== "linux" && "it needs /proc" }, async () => {
  const seams = liveForcedSaveSeams();
  const own = `${seams.procRoot}/${process.pid}`;
  assert.equal(seams.uid, userInfo().uid);
  assert.equal(await seams.ownerOf(own), seams.uid);
  const threads = await seams.list(`${own}/task`);
  assert.ok(threads.includes(String(process.pid)), threads.join(" "));
});

test("the live reads find this machine's /proc", { skip: process.platform !== "linux" && "it needs /proc" }, async () => {
  const saves = new ForcedSaves();
  await saves.onSample(pressed(0));
  assert.ok("waiting" in present(saves.read(), "the live reading of the forced saves"), JSON.stringify(saves.read()));
});
