// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the tick runs from a temporary `src/` with stub gate and wake, and an empty PATH
/**
 * A whole tick as a process: what it writes, its exit status, and the programs under it that it counts. What the line and its phases are made of is in `work-tick-cost.test.ts`.
 */
import { test } from "node:test";
import type { SpawnCount } from "./work-tick-cost.types.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EXIT, childrenCpuMs } from "../../work-tick-program.ts";
import { burnCpu, runTick } from "../../work-tick-cost/tick-run-fixture.ts";

/** One quiet tick, run once and read by every test that asks about one. */
const quietTick = (() => {
  let quiet: ReturnType<typeof runTick> | undefined;
  return () => (quiet ??= runTick({ gate: "process.exit(0);" }));
})();
const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : (a > b ? 1 : 0));

test("#3566 CONTROL: a tick that does NOTHING still writes the line, with ZERO wakes and no commands it did not start", () => {
  const { ran, lines } = quietTick();
  assert.equal(ran.status, EXIT.QUIET, ran.stderr);
  assert.equal(lines.length, 1, "one line per tick");
  const [line] = lines;
  assert.equal(line.exit, EXIT.QUIET);
  assert.equal(line.wakes, 0);
  assert.ok(line.wallMs > 0 && line.cpuMs.self > 0, JSON.stringify(line));
  assert.deepEqual(Object.keys(line.phases).filter((name) => ["startup", "gate", "roster"].includes(name)).toSorted(compareCodeUnits), ["gate", "roster", "startup"]);
  assert.equal(line.phases.wake, undefined, "a quiet tick never runs wake, so it has no wake phase");
  assert.equal(line.spawns.node.n, 1, "the gate is the one process this tick started");
  const named = (command: string) => Object.entries(line.subcommands).filter(([key]) => key.startsWith(`${command} `)).reduce((sum, [, entry]) => sum + (entry as SpawnCount).n, 0);
  for (const command of ["gh", "git", "herdr"]) {
    assert.equal(named(command), line.spawns[command]?.n ?? 0, `every ${command} the tick started is named by a subcommand, none twice or lost: ${JSON.stringify(line.subcommands)}`);
  }
  assert.equal(Object.keys(line.subcommands).some((key) => key.startsWith("node ")), false, "a node is not named by a subcommand");
});

test("#3566: wakes are counted from what wake reports, and wake is a phase", () => {
  const gate = String.raw`process.stderr.write("github-status: operational (call 251 ms).\n"); process.exit(1);`;
  const { ran, lines } = runTick({ gate, wake: String.raw`process.stdout.write("WOKE a\nWOKE b\n");` });
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(lines[0].wakes, 2);
  assert.ok(lines[0].phases.wake.wallMs >= 0);
  assert.deepEqual(lines[0].phases["github-status"], { wallMs: 251 }, "what the gate said on stderr reaches the meter");
});

test("#3566: a command the GATE starts is counted by command, with its wall -- the tick's own CPU alone under-reads it", () => {
  const gate = `import { execFileSync } from "node:child_process";\n`
    + `for (let i = 0; i < 2; i += 1) execFileSync(process.execPath, ["-e", "setTimeout(() => {}, 150)"]);\n`
    + `process.exit(0);\n`;
  const { lines } = runTick({ gate });
  const [line] = lines;
  assert.equal(line.spawns.node.n, 3, "the gate (started by the tick) plus the two it started");
  assert.ok(line.spawns.node.wallMs >= 300, `two 150 ms children are at least 300 ms of wall: ${JSON.stringify(line.spawns)}`);
  assert.ok(line.slowest.length > 0 && line.slowest.length <= 5);
  assert.ok(line.slowest[0].ms >= line.slowest.at(-1).ms, "slowest first");
  assert.ok(line.hottest.length > 0 && line.hottest.length <= 5 && line.hottest[0].cpuMs >= line.hottest.at(-1).cpuMs, "hottest first");
});

test("#3566 slice 7 CONTROL: a quiet tick's line carries `phaseCalls`, and every phase in it is a phase the line also timed", () => {
  const { lines } = quietTick();
  const { phaseCalls, phases } = lines[0];
  assert.equal(typeof phaseCalls, "object", JSON.stringify(lines[0]));
  for (const name of Object.keys(phaseCalls)) assert.ok(Object.hasOwn(phases, name), `${name} is attributed to a phase the line does not have`);
  assert.deepEqual(Object.keys(phaseCalls.gate), ["node"], "the tick started the gate (one node) inside its phase; the gate's OWN children are another process, counted whole-tick");
});

test("END TO END: a tick whose cost line cannot be written still ends with its own exit status, and says why", () => {
  const { ran } = runTick({ gate: "process.exit(0);", costIsADirectory: true });
  assert.equal(ran.status, EXIT.QUIET, "the tick did its work");
  assert.match(ran.stderr, /TICK COST NOT RECORDED at .*tick-cost\.jsonl/);
});

test("#3566: children's CPU is read from /proc/self/stat past a command name with spaces and brackets, and a REAL child moves it", () => {
  const before = childrenCpuMs();
  spawnSync(process.execPath, ["-e", burnCpu(300)]);
  assert.ok(childrenCpuMs() - before >= 150, `a 300 ms busy child moved children CPU by ${childrenCpuMs() - before} ms`);
});
