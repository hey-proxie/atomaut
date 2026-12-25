// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the /proc files, their refusals and the clock are made up; nothing is spawned
/** HEY-367: a process the board may not read is unknown, not absent, so its command is never called stalled; one that has ended is left out */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readRunProcesses } from "../host-pressure/run-processes.ts";
import type { ProcSeams } from "../host-pressure/run-processes.types.ts";
import { hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import { StalledCommands } from "./watch.ts";

const UNIT = "agent-org-run-HEY_1";
const SCOPE = `${UNIT}-1.scope`;
const OUTPUT = "/tmp/claude/tasks/b8afdg9lw.output";
const LOOK_MS = 15_000;
const START = Date.parse("2026-12-24T18:15:00Z");
const AGENT = 100;
const SHELL = 101;
const PLANTED = 102;
const CHILD = 103;

/** How one made-up process reads: under `ppid`, in `state`, with the file named by `fails` answering that error code. A `busy` one uses more CPU at every reading. */
type Planted = Readonly<{ ppid: number; state?: string; fails?: Readonly<{ file: string; code: string }>; busy?: boolean }>;

const refusedIo = { file: "io", code: "EACCES" };

/** How many tellings 11 minutes of looks make of the command in `table`, whose processes under `writers` write to its output file. */
async function tellingsOf(table: ReadonlyMap<number, Planted>, writers: readonly number[] = [SHELL]): Promise<number> {
  const proc = procOf(table);
  let told = 0;
  let at = START;
  const guard = new StalledCommands({
    processes: (scopes) => readRunProcesses(proc, "/slice", scopes),
    links: async (pid) => (writers.includes(pid) ? [OUTPUT] : []),
    fileState: async () => ({ size: 900, mtimeMs: START }),
    slotWaiters: () => [],
    fleetCommand: () => ["fleet"],
    frozen: () => [],
    tell: async () => {
      told += 1;
      return "told";
    },
    log: () => {},
  });
  for (; at <= START + 11 * 60_000; at += LOOK_MS) {
    guard.onSample(hostSample({ at, scopes: [scopeSample({ unit: UNIT, scope: SCOPE, bytes: 1 })] }));
    await guard.settled();
  }
  return told;
}

/** The `/proc/<pid>/stat` line of `pid`, under `ppid` in `state`, having used `ticks`. */
const statLine = (pid: number, { ppid, state = "S" }: Planted, ticks: number): string => `${pid} (made-up) ${[state, ppid, 0, 0, 0, 0, 0, 0, 0, 0, 0, ticks, 0, 0, 0, 0, 0, 0, 0, 1000 + pid].join(" ")}`;

/** The reads of a made-up `/proc` and slice holding `table`, keeping what is refused. */
function procOf(table: ReadonlyMap<number, Planted>): ProcSeams {
  let readings = 0;
  const textOf = (pid: number, file: string): string => {
    const planted = table.get(pid)!;
    if (planted.fails?.file === file) throw Object.assign(new Error(planted.fails.code), { code: planted.fails.code });
    if (file === "stat") return statLine(pid, planted, planted.busy === true ? (readings += 1_000) : 0);
    return file === "io" ? "read_bytes: 0\nwrite_bytes: 0\n" : `program-${pid}\0`;
  };
  const read = async (path: string): Promise<string> => {
    if (path.endsWith("cgroup.procs")) return [...table.keys()].join("\n");
    const [pid, file] = path.split("/").slice(-2);
    return textOf(Number(pid), file!);
  };
  return { procRoot: "/proc", children: async () => [], read, keepRefused: true };
}

/** The agent, the command's idle shell, and `planted` under the shell with a busy child below it. */
const tree = (planted: Planted): Map<number, Planted> => new Map([[AGENT, { ppid: 1 }], [SHELL, { ppid: AGENT }], [PLANTED, planted], [CHILD, { ppid: PLANTED, busy: true }]]);

test("HEY-367: a command with a process whose io is refused is not called stalled, and the busy child stays below it", async () => {
  assert.equal(await tellingsOf(tree({ ppid: SHELL, fails: refusedIo })), 0);
});

test("HEY-367: an idle command with a process whose io is refused is not told", async () => {
  const table = tree({ ppid: SHELL, fails: refusedIo }).set(CHILD, { ppid: PLANTED });
  assert.equal(await tellingsOf(table), 0);
});

test("HEY-367: a process whose stat is refused has no known parent, so no command of the run is told", async () => {
  assert.equal(await tellingsOf(tree({ ppid: SHELL, fails: { file: "stat", code: "EPERM" } })), 0);
});

test("HEY-367: a command whose first process may not be read is not told of by its child", async () => {
  const table = new Map<number, Planted>([[AGENT, { ppid: 1 }], [PLANTED, { ppid: AGENT, fails: refusedIo }], [CHILD, { ppid: PLANTED }]]);
  assert.equal(await tellingsOf(table, [CHILD]), 0);
});

test("HEY-367: a process that has ended is left out, and the idle command is told", async () => {
  const table = new Map<number, Planted>([[AGENT, { ppid: 1 }], [SHELL, { ppid: AGENT }], [PLANTED, { ppid: SHELL, fails: { file: "stat", code: "ENOENT" } }]]);
  assert.equal(await tellingsOf(table), 1);
});

test("HEY-367: a zombie, whose io the kernel refuses, has ended and the idle command is told", async () => {
  const table = new Map<number, Planted>([[AGENT, { ppid: 1 }], [SHELL, { ppid: AGENT }], [PLANTED, { ppid: SHELL, state: "Z", fails: refusedIo }]]);
  assert.equal(await tellingsOf(table), 1);
});

test("HEY-367: a reading that does not keep refused processes leaves them out, as the pressure watch reads", async () => {
  const proc = { ...procOf(tree({ ppid: SHELL, fails: refusedIo })), keepRefused: false };
  const processes = await readRunProcesses(proc, "/slice", [SCOPE]);
  assert.deepEqual(processes.map(({ pid }) => pid), [AGENT, SHELL, CHILD]);
});
