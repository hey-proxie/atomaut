/** HEY-474: the memory tests refuse to start on a host under pressure, and the install just before them leaves the runner's disk busy. HEY-502: the wait's marks are those tests' own, with a margin. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { waitForQuiet } from "../../../scripts/host-tests/wait-for-quiet-program.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { IO_FULL_MARK } from "../../ticket-mode/host-pressure/io-full-mark.ts";
import { IO_SOME_MARK } from "../../ticket-mode/host-pressure/io-some-mark.ts";
import type { HostSample } from "../../ticket-mode/host-pressure/sample.types.ts";
import { pressureState } from "../../ticket-mode/host-pressure/state.ts";

const SCRIPT = fileURLToPath(new URL("../../../scripts/host-tests/wait-for-quiet.ts", import.meta.url));

const psiLines = (some: number, full: number): string => `some avg10=${some.toFixed(2)} avg60=0.00 avg300=0.00 total=1\nfull avg10=${full.toFixed(2)} avg60=0.00 avg300=0.00 total=1\n`;

/** One look at a disk where some tasks stalled for `some` percent of the last 10 s, and all of them for `full`. */
const lookAt = (some: number, full: number) => run(pressureFile(psiLines(some, full)));

/** One look of the script at the pressure file `pressure`. */
const run = (pressure: string) => spawnSync(process.execPath, [SCRIPT, pressure, "1"], { encoding: "utf8" });

function pressureFile(text: string): string {
  const pressure = join(temporaryDirectory("pressure-"), "io");
  writeFileSync(pressure, text);
  return pressure;
}

test("a runner's steady 2% passes, and prints what it read", () => {
  const { status, stdout } = run(pressureFile("some avg10=2.10 avg60=2.30 avg300=2.20 total=1\nfull avg10=1.96 avg60=2.21 avg300=2.12 total=1\n"));
  assert.equal(status, 0);
  assert.match(stdout, /some avg10=2\.10 .*; full avg10=1\.96 /);
});

test("a disk at a mark the memory tests refuse fails, saying how busy and against which marks", () => {
  const atFull = lookAt(IO_FULL_MARK, IO_FULL_MARK);
  assert.equal(atFull.status, 1);
  assert.match(atFull.stderr, /^::error::wait-for-quiet: the disk is still busy: some avg10=/m);
  assert.ok(atFull.stderr.includes(`; full avg10=${IO_FULL_MARK.toFixed(2)} `), atFull.stderr);
  assert.ok(atFull.stderr.includes(`(a look passes under some avg10 ${IO_SOME_MARK / 2} and full avg10 ${IO_FULL_MARK / 2})`), atFull.stderr);
  assert.equal(lookAt(IO_SOME_MARK, 0).status, 1);
});

test("each mark of the wait is half of the figure the tests refuse at", () => {
  assert.equal(lookAt(0, IO_FULL_MARK / 2 - 0.01).status, 0);
  assert.equal(lookAt(0, IO_FULL_MARK / 2).status, 1);
  assert.equal(lookAt(IO_SOME_MARK / 2 - 0.01, 0).status, 0);
  assert.equal(lookAt(IO_SOME_MARK / 2, 0).status, 1);
});

const stateAt = (some: number, full: number) => pressureState(sampleWithIo(some, full), null).state;

/** A host with nothing stalling but its disk: `some` of its tasks for that percent of the last 10 s, all of them for `full`. */
function sampleWithIo(some: number, full: number): HostSample {
  const still = { avg10: 0, avg60: 0 };
  const calm = { some: still, full: still };
  const psi = { memory: calm, cpu: calm, io: { some: { avg10: some, avg60: 0 }, full: { avg10: full, avg60: 0 } } };
  return { at: 0, psi, availableBytes: 8, totalBytes: 8, load: 0, cores: 4, scopes: [], services: [] } as unknown as HostSample;
}

test("the figures the wait imports are the ones the memory tests are judged by", () => {
  assert.equal(stateAt(IO_SOME_MARK - 0.01, IO_FULL_MARK - 0.01), "calm");
  assert.equal(stateAt(0, IO_FULL_MARK), "pressure");
  assert.equal(stateAt(IO_SOME_MARK, 0), "busy");
});

test("a pressure file that cannot be read fails and says so, never a pass", () => {
  const missing = run(join(temporaryDirectory("pressure-"), "none"));
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /::error::wait-for-quiet: ENOENT/);
  for (const text of ["", "full avg10=0.00 avg60=0.00 avg300=0.00 total=1\n", "some avg10=0.00 avg60=0.00 avg300=0.00 total=1\n"]) assertUnreadable(text);
});

/** Assert that a pressure file holding `text` fails the script for having nothing to read. */
function assertUnreadable(text: string): void {
  const { status, stderr } = run(pressureFile(text));
  assert.equal(status, 1, text);
  assert.match(stderr, /no readable some and full lines/);
}

test("a run that names no pressure file or no count of looks fails and says so", () => {
  const none = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" });
  assert.equal(none.status, 1);
  assert.match(none.stderr, /the pressure file.*is missing/);
  const noLooks = spawnSync(process.execPath, [SCRIPT, pressureFile(psiLines(0, 0))], { encoding: "utf8" });
  assert.equal(noLooks.status, 1);
  assert.match(noLooks.stderr, /a whole number from 1/);
});

test("a count of no looks fails, even on a quiet disk", async () => {
  const quiet = pressureFile(psiLines(0, 0));
  await assert.rejects(waitForQuiet(quiet, 0), /a whole number from 1/);
});

test("a busy disk is looked at again 5 s later, and passes once it is quiet", async () => {
  const pressure = pressureFile(psiLines(0, IO_FULL_MARK));
  const waits: number[] = [];
  const lines = await waitForQuiet(pressure, 60, async (ms) => {
    waits.push(ms);
    if (waits.length === 2) writeFileSync(pressure, psiLines(0, 1));
  });
  assert.deepEqual(waits, [5000, 5000]);
  assert.match(lines, /full avg10=1\.00/);
});

test("a disk that stays busy fails after the last look, with no wait past it", async () => {
  const waits: number[] = [];
  const busy = pressureFile(psiLines(0, IO_FULL_MARK));
  await assert.rejects(waitForQuiet(busy, 3, async (ms) => void waits.push(ms)), /still busy/);
  assert.equal(waits.length, 2);
});

test("a look that cannot read the file is followed by another", async () => {
  const pressure = join(temporaryDirectory("pressure-"), "io");
  const lines = await waitForQuiet(pressure, 2, async () => writeFileSync(pressure, psiLines(0, 1)));
  assert.match(lines, /full avg10=1\.00/);
});
