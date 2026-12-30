/**
 * The watcher against Node's own profiler, on a thread that is really held. Each case is a process of its own, since the watcher watches the thread it runs on.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { realpathSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { inspectorSampler } from "./sampler.ts";
import type { ProbeAnswer, ProbeOptions } from "./watcher.e2e.types.ts";

/** The module at `path`, as a probe imports it. */
const moduleAt = (path: string): string => JSON.stringify(new URL(path, import.meta.url).href);

/** A probe that holds its thread for over a second as `hold` says, `atOnce` or once its profile has run a while, then writes what the watcher said and counted. */
function probeHolding(hold: readonly string[], { atOnce = false }: ProbeOptions = {}): ProbeAnswer {
  const directory = realpathSync(temporaryDirectory("loop-hold-"));
  const probe = join(directory, "probe.mjs");
  writeFileSync(probe, [
    "import { readFileSync } from \"node:fs\";",
    "import { execFileSync, spawn } from \"node:child_process\";",
    `const { startHoldWatcher } = await import(${moduleAt("./watcher.ts")});`,
    `const { createHoldRecord } = await import(${moduleAt("./record.ts")});`,
    "const fifo = new URL(\"./fifo\", import.meta.url).pathname;",
    "const said = [];",
    "const record = createHoldRecord();",
    `const watcher = startHoldWatcher({ name: "probe", record, root: ${JSON.stringify(directory)}, err: (line) => said.push(line) });`,
    "const pause = () => new Promise((resolve) => setTimeout(resolve, 300));",
    ...(atOnce ? [] : ["await watcher.started;", "await pause();"]),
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
    "execFileSync('mkfifo', [fifo]);",
    "await pause();",
    "spawn('sh', ['-c', 'sleep 1.4; echo x > \"$0\"', fifo], { stdio: 'ignore' });",
    "function readTheState() {",
    "  return readFileSync(fifo, \"utf8\");",
    "}",
    "readTheState();",
  ]);
  assert.equal(held.lastHour, 1);
  assert.ok(held.longestMs > 1000, String(held.longestMs));
  assert.match(held.said[0] ?? "", /^probe: the board thread was held \d+ ms \(cpu \d+ ms\), in readFileSync at probe\.mjs:\d+.* level=info\n$/);
  assert.match(held.longestIn, /^readFileSync at probe\.mjs:\d+/);
  assert.ok(cpuOf(held) < 200, held.said[0]);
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
  assert.ok(cpuOf(held) > 200, held.said[0]);
});

test("HEY-490: a spawn held under the board's ledger is named by the spawn and its caller, not by the ledger's wrapper", () => {
  const ledger = JSON.stringify(new URL("../instance-health/blocking-ledger.ts", import.meta.url).href);
  const held = probeHolding([
    `const { createBlockingLedger } = await import(${ledger});`,
    "createBlockingLedger({ err: () => {} }).install();",
    "function askAProgram() {",
    "  return execFileSync('sleep', ['1.4']);",
    "}",
    "askAProgram();",
  ]);
  assert.match(held.longestIn, /^execFileSync at .*probe\.mjs:\d+/);
  assert.doesNotMatch(held.longestIn, /blocking-ledger/);
});

test("HEY-490: a hold made as soon as the watcher starts is named, since the profile already runs", () => {
  const held = probeHolding([
    "function readTheSettings() {",
    "  const until = Date.now() + 1400;",
    "  while (Date.now() < until);",
    "}",
    "readTheSettings();",
  ], { atOnce: true });
  assert.match(held.longestIn, /^readTheSettings at probe\.mjs:\d+/);
});

test("HEY-490: the profile samples the thread every 10 ms, so that a minute of it stays small", async () => {
  const sampler = inspectorSampler();
  await sampler.start();
  const until = Date.now() + 400;
  while (Date.now() < until);
  const { samples = [] } = await sampler.stop();
  assert.ok(samples.length > 0 && samples.length < 150, String(samples.length));
  await sampler.start();
  const next = await sampler.stop();
  assert.ok(next.nodes.length > 0, "the same sampler profiles again, as each restart asks it to");
});

test("HEY-490: with nothing given in their place, the line goes to standard error and names the paths from the checkout", () => {
  const directory = temporaryDirectory("loop-hold-default-");
  const probe = join(directory, "probe.mjs");
  writeFileSync(probe, [
    `const { startHoldWatcher } = await import(${moduleAt("./watcher.ts")});`,
    `const { createHoldRecord } = await import(${moduleAt("./record.ts")});`,
    "startHoldWatcher({ name: \"probe\", record: createHoldRecord() });",
    "function readTheSettings() {",
    "  const until = Date.now() + 1400;",
    "  while (Date.now() < until);",
    "}",
    "readTheSettings();",
    "await new Promise((resolve) => setTimeout(resolve, 300));",
    "",
  ].join("\n"));
  const run = spawnSync(process.execPath, [probe], { encoding: "utf8", timeout: 30_000 });
  const fromCheckout = relative(fileURLToPath(new URL("../../../", import.meta.url)), realpathSync(probe));
  assert.match(run.stderr, /probe: the board thread was held \d+ ms .* in readTheSettings at .* level=info\n/);
  assert.ok(run.stderr.includes(`in readTheSettings at ${fromCheckout}:`), run.stderr);
});

test("HEY-490: the line of a board's health starts with the board's name", () => {
  const directory = temporaryDirectory("loop-hold-health-");
  const probe = join(directory, "probe.mjs");
  writeFileSync(probe, [
    `const { startHealth } = await import(${moduleAt("../instance-health/health-route.ts")});`,
    "startHealth(\"probe\");",
    "const until = Date.now() + 1400;",
    "while (Date.now() < until);",
    "await new Promise((resolve) => setTimeout(resolve, 300));",
    "",
  ].join("\n"));
  const run = spawnSync(process.execPath, [probe], { encoding: "utf8", timeout: 30_000 });
  assert.match(run.stderr, /probe: the board thread was held \d+ ms/);
});
