// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here reaches the network or a real `gh`.
 * Only erasable TypeScript may be used (no enum, namespace or parameter property), because node strips the types itself.
 * The kept half of the cost file holds a day of ticks, about 1.6 MiB at about 2.5 KiB a tick.
 * The `/proc/self/stat` fields 13 to 16 are utime, stime, cutime and cstime, in clock ticks of 100 a second.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { EXIT, TICK_COST_BYTES, TICK_COST_FILE, appendTickCost, childrenCpuMs, createMeter, readUnitFacts, tickCostPath } from "./work-tick.ts";
import { currentCensusPhase } from "./lib/spawn-census.ts";
import { SRC, burnCpu, gateSaying, runTick, scripted, withTempDir } from "./work-tick-cost/tick-run-fixture.ts";
import { forgetActivation } from "./plugins/active.ts";

afterEach(() => forgetActivation());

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

test("#3566 CONTROL: a tick that does NOTHING still writes the line, with ZERO wakes and no commands it did not start", () => {
  const { ran, lines } = runTick({ gate: "process.exit(0);" });
  assert.equal(ran.status, EXIT.QUIET, ran.stderr);
  assert.equal(lines.length, 1, "one line per tick");
  const [line] = lines;
  assert.equal(line.exit, EXIT.QUIET);
  assert.equal(line.wakes, 0);
  assert.ok(line.wallMs > 0 && line.cpuMs.self > 0, JSON.stringify(line));
  assert.deepEqual(Object.keys(line.phases).filter((name) => ["startup", "gate", "roster"].includes(name)).sort(), ["gate", "roster", "startup"]);
  assert.equal(line.phases.wake, undefined, "a quiet tick never runs wake, so it has no wake phase");
  assert.equal(line.spawns.node.n, 1, "the gate is the one process this tick started");
  const named = (command: string) => Object.entries(line.subcommands).filter(([key]) => key.startsWith(`${command} `)).reduce((sum, [, entry]) => sum + (entry as { n: number }).n, 0);
  for (const command of ["gh", "git", "herdr"]) {
    assert.equal(named(command), line.spawns[command]?.n ?? 0, `every ${command} the tick started is named by a subcommand, none twice or lost: ${JSON.stringify(line.subcommands)}`);
  }
  assert.equal(Object.keys(line.subcommands).some((key) => key.startsWith("node ")), false, "a node is not named by a subcommand");
});

test("#3566: a second tick APPENDS a second line rather than replacing the first", () => {
  const { lines } = runTick({ gate: "process.exit(0);", ticks: 2 });
  assert.equal(lines.length, 2);
  assert.notEqual(lines[0].at, lines[1].at, "two ticks, two readings");
});

test("#3566: wakes are counted from what wake reports, and wake is a phase", () => {
  const { ran, lines } = runTick({ gate: "process.exit(1);", wake: 'process.stdout.write("WOKE a\\nWOKE b\\n");' });
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(lines[0].wakes, 2);
  assert.ok(lines[0].phases.wake.wallMs >= 0);
});

test("#3566: a command the GATE starts is counted by command, with its wall -- the tick's own CPU alone under-reads it", () => {
  const gate = `import { execFileSync } from "node:child_process";\n`
    + `for (let i = 0; i < 2; i += 1) execFileSync(process.execPath, ["-e", "setTimeout(() => {}, 150)"]);\n`
    + `process.exit(0);\n`;
  const { lines } = runTick({ gate });
  const [line] = lines;
  assert.equal(line.spawns.node.n, 3, "the gate (started by the tick) plus the two it started");
  assert.ok(line.spawns.node.wallMs >= 300, `two 150 ms children are at least 300 ms of wall: ${JSON.stringify(line.spawns)}`);
  assert.ok(line.slowest.length >= 1 && line.slowest.length <= 5);
  assert.ok(line.slowest[0].ms >= line.slowest[line.slowest.length - 1].ms, "slowest first");
  assert.ok(line.hottest.length >= 1 && line.hottest.length <= 5 && line.hottest[0].cpuMs >= line.hottest[line.hottest.length - 1].cpuMs, "hottest first");
});

test("#3566: a cost line that cannot be WRITTEN is said on stderr and does not change the tick's exit", () => {
  const { ran } = runTick({ gate: "process.exit(0);", costIsADirectory: true });
  assert.equal(ran.status, EXIT.QUIET, "the tick did its work");
  assert.match(ran.stderr, /TICK COST NOT RECORDED at .*tick-cost\.jsonl/);
});

test("#3566: the cost file sits beside the ledger and is trimmed to its last lines past the cap, never emptied", () => {
  assert.equal(tickCostPath("/state/agent-org/wake-ledger"), `/state/agent-org/${TICK_COST_FILE}`);
  withTempDir("tick-cost-trim-", assertTrimmedCostFileKeepsNewest);
});

function assertTrimmedCostFileKeepsNewest(dir: string): void {
  const path = join(dir, TICK_COST_FILE);
  const line = JSON.stringify({ pad: "x".repeat(1000) });
  const count = Math.ceil(TICK_COST_BYTES / line.length) + 50;
  for (let index = 0; index < count; index += 1) appendTickCost(path, { pad: "x".repeat(1000), index });
  const kept = readFileSync(path, "utf8").split("\n").filter(Boolean).map((text) => JSON.parse(text));
  assert.ok(kept.length > 0 && kept.length < count, `${kept.length} of ${count}`);
  assert.equal(kept[kept.length - 1].index, count - 1, "the newest line survives the trim");
  const oneLine = 1100;
  assert.ok(statSync(path).size >= TICK_COST_BYTES / 2 - oneLine && TICK_COST_BYTES / 2 >= 1.6 * 1024 * 1024, `${statSync(path).size} bytes kept`);
}


test("#3566: children's CPU is read from /proc/self/stat past a command name with spaces and brackets, and a REAL child moves it", () => {
  const fields = Array.from({ length: 52 }, (_, index) => String(index + 1));
  fields[13] = "0"; fields[14] = "0"; fields[15] = "150"; fields[16] = "50";
  const stat = `4242 (a (b) c) ${fields.slice(2).join(" ")}\n`;
  assert.equal(childrenCpuMs(() => stat), 2000);
  const before = childrenCpuMs();
  spawnSync(process.execPath, ["-e", burnCpu(300)]);
  assert.ok(childrenCpuMs() - before >= 150, `a 300 ms busy child moved children CPU by ${childrenCpuMs() - before} ms`);
});


test("#3566 slice 7: the meter names the phase while its step runs, clears it after, and clears it when the step THROWS", () => {
  const meter = createMeter({ ...scripted({ wall: [0, 1, 1, 2, 2, 3], cpu: [0, 0, 0, 0, 0, 0] }), uptimeMs: () => 0, maxRssKb: () => 0 });
  assert.equal(currentCensusPhase(), undefined);
  assert.equal(meter.phase("gate", () => currentCensusPhase()), "gate");
  assert.equal(currentCensusPhase(), undefined, "a finished phase leaves no name behind");
  assert.throws(() => meter.phase("wake", () => { throw new Error("boom"); }), /boom/);
  assert.equal(currentCensusPhase(), undefined, "a throwing phase cannot leave a stale name for the spawns after it");
});

test("#3566 slice 7 CONTROL: a quiet tick's line carries `phaseCalls`, and every phase in it is a phase the line also timed", () => {
  const { lines } = runTick({ gate: "process.exit(0);" });
  const { phaseCalls, phases } = lines[0];
  assert.equal(typeof phaseCalls, "object", JSON.stringify(lines[0]));
  for (const name of Object.keys(phaseCalls)) assert.ok(name in phases, `${name} is attributed to a phase the line does not have`);
  assert.deepEqual(Object.keys(phaseCalls.gate), ["node"], "the tick started the gate (one node) inside its phase; the gate's OWN children are another process, counted whole-tick");
});

test("#3566: the tick still has ONE exit, so no path out of main() skips the cost line", () => {
  const source = readFileSync(join(SRC, "work-tick.ts"), "utf8");
  assert.equal((source.match(/process\.exit\(/g) ?? []).length, 1);
});

test("#3730: the gate's `github-status: operational (call N ms).` line is a phase of its own, named beside `gate` and not folded into it", () => {
  const { lines } = runTick({ gate: gateSaying("github-status: operational (call 251 ms).") });
  const { phases } = lines[0];
  assert.deepEqual(phases["github-status"], { wallMs: 251 }, JSON.stringify(phases));
  assert.ok("gate" in phases, "the gate is still a phase: the call's wall sits INSIDE its wall, so the two are read beside each other and never added");
});

test("#3730: a read that FAILED (`UNKNOWN (...; N ms)`) and a held one (`GITHUB INCIDENT: ... (call N ms)`) carry their wall too, so a slow failing page is visible", () => {
  const unknown = runTick({ gate: gateSaying("github-status: UNKNOWN (no answer within the bound; 5003 ms) -- nothing is held, the gate reads as it always did.") });
  assert.deepEqual(unknown.lines[0].phases["github-status"], { wallMs: 5003 });
  const incident = runTick({ gate: gateSaying("GITHUB INCIDENT: Actions degraded (call 1840 ms); holding 2 runner-start order(s) #1 #2.") });
  assert.deepEqual(incident.lines[0].phases["github-status"], { wallMs: 1840 });
});

test("#3730 CONTROL: a gate that says no such line, or one whose wall was not read, adds NO phase and the tick neither fails nor writes a zero", () => {
  for (const gate of [gateSaying(), gateSaying("github-status: UNKNOWN (the worker could not start (boom); wall not read) -- nothing is held."),
    gateSaying("github-status: operational (call N ms)."), gateSaying("a line that merely mentions github-status: operational (call 9 ms).")]) assertNoGithubStatusPhase(gate);
});

function assertNoGithubStatusPhase(gate: string): void {
  const { ran, lines } = runTick({ gate });
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(lines.length, 1, "the cost line is still written");
  assert.equal("github-status" in lines[0].phases, false, JSON.stringify(lines[0].phases));
}


/** The two `ExecStartPre` lines `systemctl --user --timestamp=us+utc show` prints, the second with its exit time cut. */
const SHOWN = [
  "InactiveExitTimestampMonotonic=294018254587",
  "ExecMainStartTimestampMonotonic=294022254587",
  "ExecStartPre={ path=/home/agent/.local/bin/node ; argv[]=/home/agent/.local/bin/node --import=./src/lib/crash-exit.ts src/update-tool.ts ; ignore_errors=yes ; start_time=[Sun 2026-10-11 16:25:20.953680 UTC] ; stop_time=[Sun 2026-10-11 16:25:21.579646 UTC] ; pid=127448 ; code=exited ; status=0 }",
  "ExecStartPre={ path=/usr/bin/env ; argv[]=/usr/bin/env -C /home/agent/repos/a11y-witness /home/agent/.local/bin/node update-primary.ts ; ignore_errors=yes ; start_time=[Sun 2026-10-11 16:25:21.579806 UTC] ; stop_time=[n/a] ; pid=127676 ; code=exited ; status=0 }",
].join("\n");

const unitFacts = (shown: string) => readUnitFacts({
  env: { INVOCATION_ID: "x" }, readText: (path) => (path === "/proc/self/cgroup" ? "0::/user.slice/a11ign-work-tick.service\n" : "1048576"),
  run: (_file, args) => { assert.ok(args.includes("--timestamp=us+utc") && args.includes("--property=ExecStartPre"), `asked for the steps in microseconds: ${args}`); return shown; },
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
  const { lines } = runTick({ gate: "process.exit(0);" });
  assert.equal(lines.length, 1);
  assert.ok("prestartSteps" in lines[0], `the line has the field: ${Object.keys(lines[0])}`);
  assert.equal(lines[0].prestartSteps, null, "off systemd the steps are unknown, not an empty list");
});
