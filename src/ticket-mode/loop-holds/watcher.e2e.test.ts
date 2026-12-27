/**
 * The watcher against Node's own profiler, on a thread that is really held. Each case is a process of its own, since the watcher watches the thread it runs on.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { ProbeAnswer } from "./watcher.e2e.types.ts";

/** A probe that holds its thread for 1.2 s as `hold` says, then writes what the watcher said and counted. */
function probeHolding(hold: readonly string[]): ProbeAnswer {
  const directory = temporaryDirectory("loop-hold-");
  const probe = join(directory, "probe.mjs");
  const moduleAt = (path: string): string => JSON.stringify(new URL(path, import.meta.url).href);
  writeFileSync(probe, [
    "import { readFileSync } from \"node:fs\";",
    "import { execFileSync, spawn } from \"node:child_process\";",
    `const { startHoldWatcher } = await import(${moduleAt("./watcher.ts")});`,
    `const { createHoldRecord } = await import(${moduleAt("./record.ts")});`,
    "const fifo = new URL(\"./fifo\", import.meta.url).pathname;",
    "const said = [];",
    "const record = createHoldRecord();",
    `const watcher = startHoldWatcher({ name: "probe", record, root: ${JSON.stringify(directory)}, err: (line) => said.push(line) });`,
    "await watcher.started;",
    "const pause = () => new Promise((resolve) => setTimeout(resolve, 300));",
    "await pause();",
    ...hold,
    "await pause();",
    "process.stdout.write(JSON.stringify({ said, ...record.figures() }));",
    "",
  ].join("\n"));
  const run = spawnSync(process.execPath, [probe], { encoding: "utf8", timeout: 30_000 });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

const cpuOf = ({ said }: ProbeAnswer): number => Number(/\(cpu (\d+) ms\)/.exec(said[0] ?? "")?.[1]);

test("HEY-490: a thread held in a file read is named by the read and the function that made it", () => {
  const held = probeHolding([
    "execFileSync(\"mkfifo\", [fifo]);",
    "await pause();",
    "spawn(\"sh\", [\"-c\", 'sleep 1.4; echo x > \"$0\"', fifo], { stdio: \"ignore\" });",
    "function readTheState() {",
    "  return readFileSync(fifo, \"utf8\");",
    "}",
    "readTheState();",
  ]);
  assert.equal(held.lastHour, 1);
  assert.ok(held.longestMs > 1_000, String(held.longestMs));
  assert.match(held.said[0] ?? "", /^probe: the board thread was held \d+ ms \(cpu \d+ ms\), in readFileSync at probe\.mjs:\d+.* level=info\n$/);
  assert.match(held.longestIn, /^readFileSync at probe\.mjs:\d+/);
  assert.ok(cpuOf(held) < 500, held.said[0]);
});

test("HEY-490: a thread held computing is named by the function that computed", () => {
  const held = probeHolding([
    "function addItAllUp() {",
    "  const until = Date.now() + 1400;",
    "  let sum = 0;",
    "  while (Date.now() < until) for (let at = 0; at < 10_000; at++) sum += at;",
    "  return sum;",
    "}",
    "addItAllUp();",
  ]);
  assert.match(held.longestIn, /^addItAllUp at probe\.mjs:\d+/);
  assert.ok(cpuOf(held) > 300, held.said[0]);
});
