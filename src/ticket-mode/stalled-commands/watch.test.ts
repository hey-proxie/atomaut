/** HEY-367: a background command that has stood still for 10 minutes is told to its worker once, and a wait that is meant is not */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { WATCH_SCRIPT } from "../../suite-slots/suite-slots-program.ts";
import type { RunProcess } from "../host-pressure/host-readings/run-processes.types.ts";
import { hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import { StalledCommands } from "./watch.ts";
import type { EachLook, FileState, GuardSeams, ProcessPlace, SlotWaiter, TimedNotice, Told } from "./watch.types.ts";

const UNIT = "agent-org-run-HEY_1";
const SCOPE = `${UNIT}-1.scope`;
const TASK = "b8afdg9lw";
const OUTPUT = `/tmp/claude/tasks/${TASK}.output`;
const LOOK_MS = 5000;
const MINUTE = 60_000;
const START = Date.parse("2026-12-24T18:15:00Z");
const AGENT = 100;
const SHELL = 101;

/** The agent and the shell Claude Code starts for the command, with `below` under the shell. */
const command = (...below: RunProcess[]): RunProcess[] => [proc({ pid: AGENT, ppid: 1 }, "claude"), proc({ pid: SHELL, ppid: AGENT }, "bash -c source snapshot.sh && eval the-command"), ...below];

/** One made-up process, `pid` under `ppid`, running `line`, with `over` for what else it names. Its output goes to the task's file. */
function proc({ pid, ppid }: ProcessPlace, line: string, over: Partial<RunProcess> = {}): RunProcess {
  return { pid, ppid, started: 1000 + pid, command: line, argv: line.split(" "), diskBytes: 0, readBytes: 0, cpuTicks: 0, reapedTicks: 0, scope: SCOPE, unit: UNIT, budget: false, ...over };
}

/** The hung full test run of the ticket: the suite slot's watcher and its `sleep`, an idle runner and two browsers. */
const hungSuite = (): RunProcess[] => command(
  proc({ pid: 200, ppid: SHELL }, "node node_modules/.bin/rstest run"),
  proc({ pid: 201, ppid: 200 }, "/bin/sh -c watch", { argv: ["/bin/sh", "-c", WATCH_SCRIPT, "suite-slot-watch"] }),
  proc({ pid: 202, ppid: 201 }, "sleep 1"),
  proc({ pid: 300, ppid: 200 }, "/opt/chrome --headless"),
  proc({ pid: 301, ppid: 200 }, "/opt/chrome --headless"),
);

/** A guard over a made-up run of `processes`: what was told, and `state.answer` as what the pool says to each telling. */
function rig(processes: RunProcess[] = hungSuite()) {
  const table = new Map(processes.map((each) => [each.pid, each]));
  const told: TimedNotice[] = [];
  const logged: string[] = [];
  const state = { frozen: [] as string[], waiters: [] as SlotWaiter[], answer: "told" as Told | "never ends", files: new Map<string, FileState>([[OUTPUT, { size: 900, mtimeMs: START }]]), broken: false };
  let at = START;
  const seams: GuardSeams = {
    processes: async (scopes) => {
      if (state.broken) throw new Error("no /proc");
      return table.values().filter((each) => scopes.includes(each.scope)).toArray();
    },
    links: async (pid) => (pid === AGENT ? ["socket:[1]"] : [OUTPUT, OUTPUT]),
    fileState: async (path) => state.files.get(path) ?? null,
    slotWaiters: () => state.waiters,
    fleetCommand: () => ["fleet"],
    frozen: () => state.frozen,
    tell: async (_unit, notice) => {
      told.push({ ...notice, at });
      return state.answer === "never ends" ? new Promise<Told>(() => {}) : state.answer;
    },
    log: (line) => void logged.push(line),
  };
  const guard = new StalledCommands(seams);
  const sample = () => hostSample({ at, scopes: [scopeSample({ unit: UNIT, scope: SCOPE, bytes: 1 })] });
  const look = (): Promise<void> => {
    guard.onSample(sample());
    return guard.settled();
  };
  const lookEveryFiveSecondsFor = async (ms: number, each: EachLook = () => {}): Promise<void> => {
    for (const end = at + ms; at < end; at += LOOK_MS) {
      each();
      await look();
    }
  };
  const change = (pid: number, over: Partial<RunProcess>): void => void table.set(pid, { ...present(table.get(pid), "the process record of the changed pid"), ...over });
  const runWithoutWaiting = async (ms: number): Promise<void> => {
    for (const end = at + ms; at < end; at += LOOK_MS) await sampleAndTurn();
  };
  const sampleAndTurn = async (): Promise<void> => {
    guard.onSample(sample());
    await new Promise((done) => setImmediate(done));
  };
  return { table, told, logged, state, run: lookEveryFiveSecondsFor, runWithoutWaiting, change };
}

test("HEY-367: a hung test run beside a suite slot watcher and two browsers is told once, within 11 minutes", async () => {
  const made = rig();
  await made.run(11 * MINUTE);
  assert.equal(made.told.length, 1);
  assert.ok(made.told[0].at - START <= 11 * MINUTE);
  assert.equal(made.told[0].task, TASK);
  assert.equal(made.told[0].text, `Your background command \`node node_modules/.bin/rstest run\` (background task ${TASK}) has stood still since 18:15Z (10 min): almost no CPU used and no new output. Still open: chrome x2 (pid 300 and others). `
    + "If it hangs, stop it, find out why and run it again. If it waits on purpose, carry on waiting. The board stopped nothing and will not say this again for this command.");
  await made.run(60 * MINUTE);
  assert.equal(made.told.length, 1);
});

test("HEY-367: a command is not told before it has stood still for 10 minutes", async () => {
  const made = rig();
  await made.run(10 * MINUTE);
  assert.equal(made.told.length, 0);
});

test("HEY-367: a fleet wait is not told", async () => {
  const made = rig(command(proc({ pid: 200, ppid: SHELL }, "fleet job wait fj-1")));
  await made.run(30 * MINUTE);
  assert.deepEqual(made.told, []);
});

test("HEY-367: a budget wait is not told, and the command it starts later has the whole 10 minutes", async () => {
  const made = rig(command(proc({ pid: 200, ppid: SHELL }, "node /tool/src/bin.ts budget run --name=suite -- npm test")));
  await made.run(30 * MINUTE);
  assert.deepEqual(made.told, []);
  made.table.set(400, proc({ pid: 400, ppid: 200 }, "npm test"));
  await made.run(9 * MINUTE);
  assert.deepEqual(made.told, [], "the 30 minutes of the wait are not counted against the command");
  await made.run(2 * MINUTE);
  assert.equal(made.told.length, 1, "CONTROL: a hung child of budget run is told");
});

for (const [name, processes] of [
  ["a sleep", [proc({ pid: 200, ppid: SHELL }, "sleep 3600")]],
  ["a lock", [proc({ pid: 200, ppid: SHELL }, "flock /tmp/x.lock true")]],
  ["a sleep piped through tail", [proc({ pid: 200, ppid: SHELL }, "sleep 3600"), proc({ pid: 201, ppid: SHELL }, "tail -20")]],
  ["a followed tail", [proc({ pid: 200, ppid: SHELL }, "tail -f build.log")]],
  ["a budget lease", [proc({ pid: 200, ppid: SHELL }, "node /tool/commands/ticket-mode/jobserver/budget-cli.ts acquire --name=x --wait")]],
  ["a local review", [proc({ pid: 200, ppid: SHELL }, "node /tool/src/bin.ts ticket:review-local"), proc({ pid: 201, ppid: 200 }, "codex exec")]],
] as const) {
  test(`HEY-367: ${name} is a wait on purpose and is not told`, async () => {
    const made = rig(command(...processes));
    await made.run(30 * MINUTE);
    assert.deepEqual(made.told, []);
  });
}

test("HEY-367: a process that waits for a suite slot is not told, and is told once the record is gone and it stands still", async () => {
  const made = rig(command(proc({ pid: 200, ppid: SHELL }, "node rstest run")));
  made.state.waiters = [{ pid: 200, startTime: "1200" }];
  await made.run(30 * MINUTE);
  assert.deepEqual(made.told, []);
  made.state.waiters = [];
  await made.run(11 * MINUTE);
  assert.equal(made.told.length, 1);
});

test("HEY-367: a hung command piped through tail is told", async () => {
  const made = rig(command(proc({ pid: 200, ppid: SHELL }, "node hang.js"), proc({ pid: 201, ppid: SHELL }, "tail -20")));
  await made.run(11 * MINUTE);
  assert.equal(made.told.length, 1);
});

test("HEY-367: a busy silent command at 2% of a core is not told", async () => {
  const made = rig(command(proc({ pid: 200, ppid: SHELL }, "node crunch.js")));
  await made.run(30 * MINUTE, () => made.change(200, { cpuTicks: present(made.table.get(200), "the process record for pid 200").cpuTicks + 10 }));
  assert.deepEqual(made.told, []);
});

test("HEY-367: a command whose short children do the work is not told", async () => {
  const made = rig(command(proc({ pid: 200, ppid: SHELL }, "make all")));
  await made.run(30 * MINUTE, () => made.change(200, { reapedTicks: present(made.table.get(200), "the process record for pid 200").reapedTicks + 10 }));
  assert.deepEqual(made.told, []);
});

test("HEY-367: a command whose output grows is told only 10 minutes after it stops", async () => {
  const made = rig();
  await made.run(30 * MINUTE, () => made.state.files.set(OUTPUT, { size: present(made.state.files.get(OUTPUT), "the output file state of the command").size + 1, mtimeMs: START }));
  assert.deepEqual(made.told, []);
  await made.run(11 * MINUTE);
  assert.equal(made.told.length, 1);
});

test("HEY-367: a frozen run is forgotten, and its clock starts again when it thaws", async () => {
  const made = rig();
  await made.run(9 * MINUTE);
  made.state.frozen = [UNIT];
  await made.run(30 * MINUTE);
  made.state.frozen = [];
  await made.run(9 * MINUTE);
  assert.deepEqual(made.told, []);
  await made.run(2 * MINUTE);
  assert.equal(made.told.length, 1);
});

test("HEY-367: a run that does not wait is asked again at the next look, a refusal a minute later, and never once it is never", async () => {
  const made = rig();
  made.state.answer = "later";
  await made.run(11 * MINUTE);
  const asked = made.told.length;
  await made.run(MINUTE);
  assert.equal(made.told.length - asked, 4);
  made.state.answer = "refused";
  await made.run(3 * MINUTE);
  assert.equal(made.told.length - asked - 4, 3);
  made.state.answer = "never";
  await made.run(30 * MINUTE);
  assert.equal(made.told.length - asked - 7, 1);
});

test("HEY-367: a look that fails is said once in the board's log", async () => {
  const made = rig();
  made.state.broken = true;
  await made.run(MINUTE);
  assert.deepEqual(made.logged, ["stalled commands: could not look at the runs' commands: no /proc"]);
});

test("HEY-367: a telling that never ends holds up no later look, and nothing more is told while it does", async () => {
  const made = rig();
  made.state.answer = "never ends";
  await made.run(9 * MINUTE);
  await made.runWithoutWaiting(5 * MINUTE);
  assert.equal(made.told.length, 1);
});

for (const filter of ["ugrep FAIL", "sed -n 1p", "awk {print}", "cut -c1-80", "sort", "jq .", "wc -l"]) {
  test(`HEY-367: a budget wait piped through \`${filter}\` is not told`, async () => {
    const made = rig(command(proc({ pid: 200, ppid: SHELL }, "node /tool/src/bin.ts budget run --name=suite -- npm test"), proc({ pid: 201, ppid: SHELL }, filter)));
    await made.run(30 * MINUTE);
    assert.deepEqual(made.told, []);
  });
}

test("HEY-367: an idle process that left the command's shell is part of the command, so a busy command beside it is not told", async () => {
  const made = rig(command(proc({ pid: 200, ppid: SHELL }, "node crunch.js"), proc({ pid: 500, ppid: 1 }, "node helper.js")));
  await made.run(30 * MINUTE, () => made.change(200, { cpuTicks: present(made.table.get(200), "the process record for pid 200").cpuTicks + 10 }));
  assert.deepEqual(made.told, []);
});

test("HEY-367: a command that is only its shell is named by what the shell was asked to run", async () => {
  const preamble = "source /home/a/.claude/shell-snapshots/snapshot.sh 2>/dev/null || true && eval 'read -r line <'\"'\"'/tmp/a fifo'\"'\"'' < /dev/null && pwd -P >| /tmp/cwd";
  const made = rig(command().map((each) => (each.pid === SHELL ? { ...each, command: `/bin/bash -c ${preamble}`, argv: ["/bin/bash", "-c", preamble] } : each)));
  await made.run(11 * MINUTE);
  assert.ok(made.told[0].text.startsWith("Your background command `read -r line <'/tmp/a fifo'` (background task"), made.told[0].text);
});
