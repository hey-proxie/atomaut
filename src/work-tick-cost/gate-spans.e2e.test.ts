// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * `endGateSpan` measures from the gate process's own start and counts the programs that process starts, so these two ticks run as processes.
 * What the tick does with the spans is decided in `gate-spans.test.ts`, which starts nothing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { burnCpu, runTick } from "./tick-run-fixture.ts";
import type { NamedSpan, TimedSpan } from "./gate-spans.types.ts";

/**
 * A gate stub that ends the given spans through the real `endGateSpan`, each after `ms` of real wall, and then exits `code`.
 * @param steps the spans to end, as [name, ms] pairs in order
 * @param code the exit code the stub ends with
 * @param before the source that runs before the first span
 */
const spanningGate = (steps: [string, number][], code = 0, before = ""): string =>
  `import { endGateSpan } from "./lib/test-runs/spawn-census.ts";\n${before}`
  + steps.map(([name, ms]) => `await new Promise((resolve) => setTimeout(resolve, ${ms})); endGateSpan(${JSON.stringify(name)}, 0);\n`).join("")
  + `process.exit(${code});\n`;

test("#1050: the spans partition the gate's wall, so they sum to the call (the first begins at the process's start, not at the first step)", () => {
  const { lines } = runTick({ gate: spanningGate([["one", 100], ["two", 100]]) });
  const [line] = lines;
  const sum = line.gateSpans.reduce((total: number, entry: TimedSpan) => total + entry.wallMs, 0);
  assert.ok(sum >= 200 && sum <= line.phases.gate.wallMs, `spans ${sum} ms within the gate phase's ${line.phases.gate.wallMs} ms`);
  assert.ok(line.gateSpans.find((entry: NamedSpan) => entry.name === "one").wallMs >= 100);
});

test("#1050: a span counts the `gh` calls that started inside it and not the tick's earlier ones, and its CPU is the gate's own plus its children's", () => {
  const before = `import { execFileSync } from "node:child_process";\n`
    + `const reads = () => { for (let i = 0; i < 3; i += 1) { try { execFileSync("/nowhere/gh", ["pr", "list"]); } catch {} } };\n`
    + `endGateSpan("startup", 0);\nreads();\nendGateSpan("reads", 0);\n`;
  const gate = `import { endGateSpan } from "./lib/test-runs/spawn-census.ts";\n${before}`
    + `import { execFileSync as run } from "node:child_process";\nrun(process.execPath, ["-e", ${JSON.stringify(burnCpu(150))}]);\nendGateSpan("burn", 0);\nendGateSpan("empty", 0);\nprocess.exit(0);\n`;
  const { lines } = runTick({ gate });
  const byName = Object.fromEntries(lines[0].gateSpans.map((entry: NamedSpan) => [entry.name, entry]));
  assert.equal(byName.reads.ghCalls, 3);
  assert.equal(byName.startup.ghCalls, 0, "the first span begins at the gate's start, after the tick's own phases");
  assert.equal(byName.empty.ghCalls, 0);
  assert.ok(byName.burn.cpuMs >= 100, `a child that burned 150 ms of CPU is in the span's CPU: ${JSON.stringify(byName.burn)}`);
});
