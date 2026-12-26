// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here reaches the network or a real `gh`, and nothing starts a process: a whole tick as a process is `work-tick-cost.e2e.test.ts`.
 * Only erasable TypeScript may be used (no enum, namespace or parameter property), because node strips the types itself.
 * The kept half of the cost file holds a day of ticks, about 1.6 MiB at about 2.5 KiB a tick.
 * The `/proc/self/stat` fields 13 to 16 are utime, stime, cutime and cstime, in clock ticks of 100 a second.
 */
import { afterEach, test } from "node:test";
import type { Restore } from "../../index.types.ts";
import type { Recorder, SystemdRun } from "./work-tick-cost.types.ts";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TICK_COST_BYTES, TICK_COST_FILE, appendTickCost, childrenCpuMs, createMeter, readUnitFacts, relayGateStderr, tickCostPath, wokenCount } from "../../work-tick-program.ts";
import { recordCost } from "../../work-tick/tick-cost-line.ts";
import type { Run } from "../../work-tick/tick-run.types.ts";
import { currentCensusPhase } from "../../lib/test-runs/spawn-census.ts";
import { SRC, gateStderrSaying, scripted, statWithChildren, withTemporaryDirectory } from "../../work-tick-cost/tick-run-fixture.ts";
import { forgetActivation } from "../../plugins/active.ts";

afterEach(() => forgetActivation());

/**
 * A tick's run as `finish` holds it, with its files in `directory` and nothing on its census.
 * @param directory where the cost file and the census are
 * @param over the fields the test moves
 */
function runIn(directory: string, over: Partial<Run> = {}): Run {
  const path = (name: string) => join(directory, name);
  return { recordPath: path("completion.json"), costPath: path(TICK_COST_FILE), censusPath: path("census.jsonl"), gateSpansPath: path("spans.jsonl"), markerPath: path("marker.json"),
    start: { at: 0, pid: process.pid }, wakeCommand: { node: "node", args: [] }, meter: createMeter(), wakes: 0, gateKilled: false, ...over };
}

const linesIn = (path: string) => readFileSync(path, "utf8").split("\n").filter(Boolean).map((text) => JSON.parse(text));

test("#3566: a fake tick of TWO phases leaves each one's wall and CPU, and the total", () => {
  const meter = createMeter({
    ...scripted({ wall: [0, 100, 100, 1600], cpu: [10, 10, 10, 10, 60, 90] }),
    uptimeMs: () => 1700, maxRssKb: () => 2_700_000,
  });
  meter.phase("gate", () => "ignored");
  assert.equal(meter.phase("wake", () => 7), 7, "a phase returns what its step returned");
  const reading = meter.reading();
  assert.deepEqual(reading.phases.gate, { wallMs: 100, cpuMs: 0 });
  assert.deepEqual(reading.phases.wake, { wallMs: 1500, cpuMs: 50 });
  assert.equal(reading.wallMs, 1700);
  assert.equal(reading.maxRssKb, 2_700_000);
});

test("#3566: a second tick APPENDS a second line rather than replacing the first", () => {
  const lines = withTemporaryDirectory("tick-cost-append-", (directory) => {
    offSystemd(() => recordCost(0, runIn(directory)));
    recordASecondLater(runIn(directory));
    return linesIn(join(directory, TICK_COST_FILE));
  });
  assert.equal(lines.length, 2);
  assert.notEqual(lines[0].at, lines[1].at, "two ticks, two readings");
});

/**
 * Records the run's cost with the clock a second ahead, as a later tick would.
 * @param run the later tick's run
 */
function recordASecondLater(run: Run): void {
  const restore = clockAhead(1000);
  try {
    offSystemd(() => recordCost(0, run));
  } finally {
    restore();
  }
}

/**
 * @param ms how far `Date.now` is moved, until the answer is called
 */
function clockAhead(ms: number): Restore {
  const now = Date.now;
  Date.now = () => now() + ms;
  return () => { Date.now = now; };
}

test("#3566: wakes are counted from the lines wake reports, and no other line", () => {
  assert.equal(wokenCount("WOKE a\nWOKE b\nNOT WOKE c\n"), 2);
  assert.equal(wokenCount(null), 0);
});

test("#3566: the cost line carries the tick's exit, its wakes and what the census says it started, and the census file is removed", () => {
  withTemporaryDirectory("tick-cost-line-", (directory) => {
    const run = runIn(directory, { wakes: 3 });
    writeFileSync(run.censusPath, `${JSON.stringify({ cmd: "git", sub: "log", line: "git log", ms: 7, phase: "gate" })}\n`);
    const { result } = offSystemd(() => recordCost(1, run));
    assert.deepEqual([result?.exit, result?.wakes, result?.spawns], [1, 3, { git: { n: 1, wallMs: 7 } }]);
    assert.deepEqual(Object.keys(result?.phaseCalls ?? {}), ["gate"]);
    assert.throws(() => readFileSync(run.censusPath), /ENOENT/);
  });
});

test("#3566: a cost line that cannot be WRITTEN is said on stderr and does not change the tick's exit", () => {
  withTemporaryDirectory("tick-cost-unwritable-", (directory) => {
    mkdirSync(join(directory, TICK_COST_FILE));
    const { result, said } = offSystemd(() => recordCost(0, runIn(directory)));
    assert.equal(result, null, "nothing is thrown, so the tick goes on to exit with its own code");
    assert.match(said, /TICK COST NOT RECORDED at .*tick-cost\.jsonl/);
  });
});

test("#3566: children's CPU is the cutime and cstime fields of /proc/self/stat, read past the command name", () => {
  assert.equal(childrenCpuMs(() => statWithChildren(150, 50)), 2000);
});

test("#3566: the cost file sits beside the ledger and is trimmed to its last lines past the cap, never emptied", () => {
  assert.equal(tickCostPath("/state/agent-org/wake-ledger"), `/state/agent-org/${TICK_COST_FILE}`);
  withTemporaryDirectory("tick-cost-trim-", assertTrimmedCostFileKeepsNewest);
});

function assertTrimmedCostFileKeepsNewest(directory: string): void {
  const path = join(directory, TICK_COST_FILE);
  const line = JSON.stringify({ pad: "x".repeat(1000) });
  const count = Math.ceil(TICK_COST_BYTES / line.length) + 50;
  for (let index = 0; index < count; index += 1) appendTickCost(path, { pad: "x".repeat(1000), index });
  const kept = readFileSync(path, "utf8").split("\n").filter(Boolean).map((text) => JSON.parse(text));
  assert.ok(kept.length > 0 && kept.length < count, `${kept.length} of ${count}`);
  assert.equal(kept.at(-1).index, count - 1, "the newest line survives the trim");
  const oneLine = 1100;
  assert.ok(statSync(path).size >= TICK_COST_BYTES / 2 - oneLine && TICK_COST_BYTES / 2 >= 1.6 * 1024 * 1024, `${statSync(path).size} bytes kept`);
}

test("#3566 slice 7: the meter names the phase while its step runs, clears it after, and clears it when the step THROWS", () => {
  const meter = createMeter({ ...scripted({ wall: [0, 1, 1, 2, 2, 3], cpu: [0, 0, 0, 0, 0, 0] }), uptimeMs: () => 0, maxRssKb: () => 0 });
  assert.equal(currentCensusPhase(), undefined);
  assert.equal(meter.phase("gate", () => currentCensusPhase()), "gate");
  assert.equal(currentCensusPhase(), undefined, "a finished phase leaves no name behind");
  assert.throws(() => meter.phase("wake", () => { throw new Error("boom"); }), /boom/);
  assert.equal(currentCensusPhase(), undefined, "a throwing phase cannot leave a stale name for the spawns after it");
});

test("#3566: the tick still has ONE exit, so no path out of main() skips the cost line", () => {
  const source = readFileSync(join(SRC, "work-tick-program.ts"), "utf8");
  assert.equal((source.match(/process\.exit\(/g) ?? []).length, 1);
});

/**
 * The phases of a tick whose gate ran and then said `lines` on stderr.
 * @param lines what the gate printed
 */
function phasesAfterGateSaid(...lines: string[]) {
  const meter = createMeter();
  meter.phase("gate", () => undefined);
  const gate = { pid: 0, output: [], stdout: "", stderr: gateStderrSaying(...lines), status: 0, signal: null };
  offSystemd(() => relayGateStderr(gate, meter));
  return meter.reading().phases;
}

/**
 * What `record` answers when asked off systemd, with what it said on stderr.
 * @param record what records the cost
 */
function offSystemd<T>(record: Recorder<T>): SystemdRun<T> {
  const said: string[] = [];
  const restore = takeOverHost(said);
  try {
    return { result: record(), said: said.join("") };
  } finally {
    restore();
  }
}

/**
 * Removes systemd's mark from the environment and gathers stderr into `said`, and answers what puts both back.
 * @param said where the lines go
 */
function takeOverHost(said: string[]): Restore {
  const [invocation, write] = [process.env.INVOCATION_ID, process.stderr.write];
  delete process.env.INVOCATION_ID;
  process.stderr.write = ((text: string) => { said.push(text); return true; }) as typeof process.stderr.write;
  return () => {
    process.stderr.write = write;
    if (invocation !== undefined) process.env.INVOCATION_ID = invocation;
  };
}

test("#3730: the gate's `github-status: operational (call N ms).` line is a phase of its own, named beside `gate` and not folded into it", () => {
  const phases = phasesAfterGateSaid("github-status: operational (call 251 ms).");
  assert.deepEqual(phases["github-status"], { wallMs: 251 }, JSON.stringify(phases));
  assert.ok("gate" in phases, "the gate is still a phase: the call's wall sits INSIDE its wall, so the two are read beside each other and never added");
});

test("#3730: a read that FAILED (`UNKNOWN (...; N ms)`) and a held one (`GITHUB INCIDENT: ... (call N ms)`) carry their wall too, so a slow failing page is visible", () => {
  const unknown = phasesAfterGateSaid("github-status: UNKNOWN (no answer within the bound; 5003 ms) -- nothing is held, the gate reads as it always did.");
  assert.deepEqual(unknown["github-status"], { wallMs: 5003 });
  const incident = phasesAfterGateSaid("GITHUB INCIDENT: Actions degraded (call 1840 ms); holding 2 runner-start order(s) #1 #2.");
  assert.deepEqual(incident["github-status"], { wallMs: 1840 });
});

test("#3730 CONTROL: a gate that says no such line, or one whose wall was not read, adds NO phase and the tick neither fails nor writes a zero", () => {
  for (const said of [[], ["github-status: UNKNOWN (the worker could not start (boom); wall not read) -- nothing is held."],
    ["github-status: operational (call N ms)."], ["a line that merely mentions github-status: operational (call 9 ms)."]]) {
    const phases = phasesAfterGateSaid(...said);
    assert.equal("github-status" in phases, false, JSON.stringify(phases));
  }
});

/** The two `ExecStartPre` lines `systemctl --user --timestamp=us+utc show` prints, the second with its exit time cut. */
const SHOWN = [
  "InactiveExitTimestampMonotonic=294018254587",
  "ExecMainStartTimestampMonotonic=294022254587",
  "ExecStartPre={ path=/home/agent/.local/bin/node ; argv[]=/home/agent/.local/bin/node --import=./src/lib/crash-exit.ts src/update-tool.ts ; ignore_errors=yes ; start_time=[Sun 2026-10-11 16:25:20.953680 UTC] ; stop_time=[Sun 2026-10-11 16:25:21.579646 UTC] ; pid=127448 ; code=exited ; status=0 }",
  "ExecStartPre={ path=/usr/bin/env ; argv[]=/usr/bin/env -C /home/agent/repos/a11y-witness /home/agent/.local/bin/node update-primary.ts ; ignore_errors=yes ; start_time=[Sun 2026-10-11 16:25:21.579806 UTC] ; stop_time=[n/a] ; pid=127676 ; code=exited ; status=0 }",
].join("\n");

const unitFacts = (shown: string) => readUnitFacts({
  env: { INVOCATION_ID: "x" }, readText: (path) => (path === "/proc/self/cgroup" ? "0::/user.slice/a11ign-work-tick.service\n" : "1048576"),
  run: (_file, commandArguments) => { assert.ok(commandArguments.includes("--timestamp=us+utc") && commandArguments.includes("--property=ExecStartPre"), `asked for the steps in microseconds: ${commandArguments}`); return shown; },
});

test("#920: readUnitFacts reads each ExecStartPre command's wall, and a step with no exit time is null for that step only", () => {
  const facts = unitFacts(SHOWN);
  assert.equal(facts.prestartMs, 4000, "prestartMs is still the one systemd subtraction");
  assert.equal(facts.cgroupPeakKb, 1024);
  assert.deepEqual(facts.prestartSteps, [
    { command: "/home/agent/.local/bin/node --import=./src/lib/crash-exit.ts src/update-tool.ts", wallMs: 626 },
    { command: "/usr/bin/env -C /home/agent/repos/a11y-witness /home/agent/.local/bin/node update-primary.ts", wallMs: null },
  ]);
  assert.deepEqual(unitFacts("InactiveExitTimestampMonotonic=1\nExecMainStartTimestampMonotonic=2\nExecStartPre=\n").prestartSteps, [], "a unit with no ExecStartPre has no steps, which is not an unreadable one");
});

test("#920: off systemd every unit fact is null, and the steps with them", () => {
  assert.deepEqual(readUnitFacts({ env: {} }), { prestartMs: null, prestartSteps: null, cgroupPeakKb: null });
});

test("#920: the tick-cost line a tick writes carries prestartSteps (null off systemd, never absent)", () => {
  const lines = withTemporaryDirectory("tick-cost-prestart-", (directory) => {
    offSystemd(() => recordCost(0, runIn(directory)));
    return linesIn(join(directory, TICK_COST_FILE));
  });
  assert.equal(lines.length, 1);
  assert.ok("prestartSteps" in lines[0], `the line has the field: ${Object.keys(lines[0])}`);
  assert.equal(lines[0].prestartSteps, null, "off systemd the steps are unknown, not an empty list");
});
