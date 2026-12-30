/** HEY-533: what the copies are read to use, over made-up files and a clock the test moves */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { CopyUse, readCopyUnder, readingOf } from "./copy-use.ts";
import type { Reading } from "./copy-use.types.ts";

const EVERY_MS = 5000;
const MB = 1024 ** 2;

const reading = (cpuMs: number, { stallMs = 0, ioMs = 0, bytes = 100 * MB } = {}): Reading => ({ cpuMicros: cpuMs * 1000, cpuStallMicros: stallMs * 1000, ioStallMicros: ioMs * 1000, heldBytes: bytes });

/** The use of copies whose readings the test sets by scope, on a clock it moves. */
function copies() {
  const clock = { now: 1000 };
  const readings = new Map<string, Reading | null>();
  const use = new CopyUse({ read: async (scope) => readings.get(scope) ?? null, now: () => clock.now, everyMs: EVERY_MS });
  return { clock, readings, use };
}

const PRESSURE = (total: number): string => `some avg10=1.00 avg60=1.00 avg300=1.00 total=${total}\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=9\n`;
const STAT = "anon 100\nactive_file 400\ninactive_file 6000\nslab_reclaimable 500\n";

test("HEY-533: a reading is the CPU time, the stalls on CPU and disk, and the memory without the page cache", () => {
  const found = readingOf(["usage_usec 700\nuser_usec 500\n", PRESSURE(20), PRESSURE(30), "10000\n", STAT]);
  assert.deepEqual(found, { cpuMicros: 700, cpuStallMicros: 20, ioStallMicros: 30, heldBytes: 3100 });
});

test("HEY-533: a file that does not say its figure gives no reading", () => {
  const whole = ["usage_usec 700\n", PRESSURE(20), PRESSURE(30), "10000\n", STAT];
  for (let at = 0; at < 4; at++) assert.equal(readingOf(whole.with(at, "")), null, `file ${at}`);
});

test("HEY-533: demand is CPU time and both stalls over the time passed, since the start and then since the last look", async () => {
  const { clock, readings, use } = copies();
  use.started("a");
  clock.now += 5000;
  readings.set("a", reading(1000, { stallMs: 1000, ioMs: 500 }));
  assert.deepEqual(await use.look(), { scopes: ["a"], demand: 0.5, bytes: 100 * MB });
  clock.now += 5000;
  readings.set("a", reading(6000, { stallMs: 1000, ioMs: 500 }));
  assert.equal(present(await use.look(), "the demand reading from the look").demand, 1);
});

test("HEY-533: a copy that began between two looks is counted over its own time", async () => {
  const { clock, readings, use } = copies();
  use.started("a");
  clock.now += 4000;
  use.started("b");
  clock.now += 1000;
  readings.set("a", reading(0));
  readings.set("b", reading(500));
  assert.equal(present(await use.look(), "the demand reading from the look").demand, 0.5);
});

test("HEY-533: a copy that cannot be read asks for a whole core", async () => {
  const { clock, use } = copies();
  use.started("a");
  use.started("b");
  clock.now += 5000;
  assert.equal(present(await use.look(), "the demand reading from the look").demand, 2);
});

test("HEY-533: a copy that ends while it is read is left out", async () => {
  const use: CopyUse = new CopyUse({
    read: async (scope) => {
      use.ended(scope, { isMemoryStopped: false });
      return null;
    }, now: () => 0, everyMs: EVERY_MS,
  });
  use.started("a");
  assert.deepEqual(await use.look(), { scopes: [], demand: 0, bytes: 0 });
});

test("HEY-533: a look more than 2.5 seconds late is thrown away, and the time break-check was stopped is not waited", async () => {
  const { clock, readings, use } = copies();
  use.started("a");
  readings.set("a", reading(0));
  clock.now += 5000;
  await use.look();
  clock.now += 5000 + 2500;
  assert.notEqual(await use.look(), null);
  clock.now += 5000 + 2501;
  assert.equal(await use.look(), null);
  clock.now += 5000;
  await use.look();
  assert.equal(use.ended("a", { isMemoryStopped: false }).overMs, 5000 + 7500 + 5000 + 5000);
});

test("HEY-533: a run's wait is its time less its demand, never under 0, and its stall is both kinds", async () => {
  const { clock, readings, use } = copies();
  use.started("a");
  use.started("b");
  clock.now += 5000;
  readings.set("a", reading(1000, { stallMs: 200, ioMs: 300 }));
  readings.set("b", reading(9000));
  await use.look();
  const waited = use.ended("a", { isMemoryStopped: false });
  assert.deepEqual([waited.overMs, waited.waitedMs, waited.stalledMs, use.ended("b", { isMemoryStopped: false }).waitedMs], [5000, 3500, 500, 0]);
});

test("HEY-533: the most a copy was seen to hold stays after it ends, but not where its memory limit stopped it", async () => {
  const { clock, readings, use } = copies();
  use.started("kept");
  use.started("stopped");
  clock.now += 5000;
  readings.set("kept", reading(0, { bytes: 300 * MB }));
  readings.set("stopped", reading(0, { bytes: 900 * MB }));
  await use.look();
  assert.equal(use.mostBytes, 900 * MB);
  use.ended("stopped", { isMemoryStopped: true });
  use.ended("kept", { isMemoryStopped: false });
  assert.equal(use.mostBytes, 300 * MB);
});

test("HEY-533: a copy that began after break-check was stopped is not counted from a time to come", async () => {
  const { clock, readings, use } = copies();
  await use.look();
  clock.now += 20_000;
  use.started("a");
  readings.set("a", reading(0));
  await use.look();
  assert.equal(use.ended("a", { isMemoryStopped: false }).overMs, 0);
});

test("HEY-533: a scope is read from its five files under the slice, and one that is not there gives no reading", async () => {
  const slice = temporaryDirectory("copy-use-");
  mkdirSync(join(slice, "a.scope"));
  const files = { "cpu.stat": "usage_usec 700\n", "cpu.pressure": PRESSURE(20), "io.pressure": PRESSURE(30), "memory.current": "10000\n", "memory.stat": STAT };
  for (const [name, text] of Object.entries(files)) writeFileSync(join(slice, "a.scope", name), text);
  const read = readCopyUnder(slice);
  assert.deepEqual(await read("a.scope"), { cpuMicros: 700, cpuStallMicros: 20, ioStallMicros: 30, heldBytes: 3100 });
  assert.equal(await read("gone.scope"), null);
});
