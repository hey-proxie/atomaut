/** HEY-474: the memory tests refuse to start on a host under pressure, and the install just before them leaves the runner's disk busy. HEY-502: the wait's marks are those tests' own, with a margin. HEY-551: it takes as many quiet looks in a row as the pressure state does. */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { waitForQuiet } from "../../../scripts/host-tests/wait-for-quiet-program.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { IO_FULL_MARK } from "../../ticket-mode/host-pressure/marks/io-full-mark.ts";
import { IO_SOME_MARK } from "../../ticket-mode/host-pressure/marks/io-some-mark.ts";
import { QUIET_SAMPLES } from "../../ticket-mode/host-pressure/marks/quiet-samples.ts";
import type { HostSample } from "../../ticket-mode/host-pressure/sample.types.ts";
import { pressureState } from "../../ticket-mode/host-pressure/state.ts";
import type { PressureState } from "../../ticket-mode/host-pressure/state.types.ts";

const SCRIPT = fileURLToPath(new URL("../../../scripts/host-tests/wait-for-quiet.ts", import.meta.url));

const psiLines = (some: number, full: number): string => `some avg10=${some.toFixed(2)} avg60=0.00 avg300=0.00 total=1\nfull avg10=${full.toFixed(2)} avg60=0.00 avg300=0.00 total=1\n`;

const noWait = async (): Promise<void> => {};

/** Looks at a disk that holds `some` and `full` for good, with no time between two. */
const waitAt = (some: number, full: number) => waitForQuiet(pressureFile(psiLines(some, full)), QUIET_SAMPLES, noWait);

function pressureFile(text: string): string {
  const pressure = join(temporaryDirectory("pressure-"), "io");
  writeFileSync(pressure, text);
  return pressure;
}

/** A disk that reads as each text of `readings` in turn, one for each look, and as the last one from then on. Returns its file, the waits it was asked for, and the wait that moves it on. */
function disk(readings: readonly string[]) {
  const pressure = pressureFile(present(readings[0], "a first reading"));
  const waits: number[] = [];
  const wait = async (ms: number): Promise<void> => {
    waits.push(ms);
    writeFileSync(pressure, present(readings[Math.min(waits.length, readings.length - 1)], "a reading for this look"));
  };
  return { pressure, waits, wait };
}

/** A quiet reading and a busy one, each told apart from the others by its `full` figure. */
const quiet = (full: number): string => psiLines(0, full);
const busy = psiLines(0, IO_FULL_MARK);

/** Run the script for `looks` looks at the file `pressure`. */
const run = (pressure: string, looks: number) => promisify(execFile)(process.execPath, [SCRIPT, pressure, String(looks)], { encoding: "utf8" });

test("the script prints what it read of a quiet disk, and fails on a busy one", async () => {
  const absent = join(temporaryDirectory("pressure-"), "none");
  const busyFile = pressureFile(busy);
  const [passed] = await Promise.all([
    run(pressureFile("some avg10=2.10 avg60=2.30 avg300=2.20 total=1\nfull avg10=1.96 avg60=2.21 avg300=2.12 total=1\n"), QUIET_SAMPLES),
    assert.rejects(run(busyFile, QUIET_SAMPLES), { code: 1, stderr: /^::error::wait-for-quiet: the disk is still busy: some avg10=/m }),
    assert.rejects(run(absent, QUIET_SAMPLES), { code: 1, stderr: /^::error::wait-for-quiet: ENOENT/m }),
  ]);
  assert.match(passed.stdout, /some avg10=2\.10 .*; full avg10=1\.96 /);
});

test("a disk at a mark the memory tests refuse fails, saying how busy and against which marks", async () => {
  await assert.rejects(waitAt(IO_FULL_MARK, IO_FULL_MARK), (error: Error) => {
    assert.ok(error.message.includes(`; full avg10=${IO_FULL_MARK.toFixed(2)} `), error.message);
    assert.ok(error.message.includes(`(a look passes under some avg10 ${IO_SOME_MARK / 2} and full avg10 ${IO_FULL_MARK / 2})`), error.message);
    return true;
  });
  await assert.rejects(waitAt(IO_SOME_MARK, 0), /still busy/);
});

test("each mark of the wait is half of the figure the tests refuse at", async () => {
  await waitAt(0, IO_FULL_MARK / 2 - 0.01);
  await assert.rejects(waitAt(0, IO_FULL_MARK / 2), /still busy/);
  await waitAt(IO_SOME_MARK / 2 - 0.01, 0);
  await assert.rejects(waitAt(IO_SOME_MARK / 2, 0), /still busy/);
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

test("a pressure file that cannot be read fails and says so, never a pass", async () => {
  const absent = join(temporaryDirectory("pressure-"), "none");
  await assert.rejects(waitForQuiet(absent, QUIET_SAMPLES, noWait), /ENOENT/);
  for (const text of ["", "full avg10=0.00 avg60=0.00 avg300=0.00 total=1\n", "some avg10=0.00 avg60=0.00 avg300=0.00 total=1\n"]) {
    const unreadable = pressureFile(text);
    await assert.rejects(waitForQuiet(unreadable, QUIET_SAMPLES, noWait), /no readable some and full lines/);
  }
});

test("a run that names no pressure file or no count of looks fails and says so", async () => {
  await assert.rejects(promisify(execFile)(process.execPath, [SCRIPT]), { code: 1, stderr: /the pressure file.*is missing/ });
  const steady = pressureFile(quiet(0));
  await assert.rejects(promisify(execFile)(process.execPath, [SCRIPT, steady]), { code: 1, stderr: /a whole number from 3/ });
});

test("fewer looks than the quiet ones it takes is refused, even on a quiet disk", async () => {
  const steady = pressureFile(quiet(0));
  await assert.rejects(waitForQuiet(steady, QUIET_SAMPLES - 1, noWait), /a whole number from 3/);
});

test("quiet, busy, quiet, quiet, quiet returns only after the third quiet look in a row", async () => {
  const { pressure, waits, wait } = disk([quiet(1), busy, quiet(2), quiet(3), quiet(4)]);
  assert.match(await waitForQuiet(pressure, 60, wait), /full avg10=4\.00/);
  assert.deepEqual(waits, [5000, 5000, 5000, 5000]);
});

test("a disk that is always quiet is looked at as often as it takes, never fewer", async () => {
  const { pressure, waits, wait } = disk([quiet(1)]);
  await waitForQuiet(pressure, 60, wait);
  assert.equal(waits.length, QUIET_SAMPLES - 1);
});

test("a disk that stays busy fails with its figure, with no wait past the last look", async () => {
  const { pressure, waits, wait } = disk([busy]);
  await assert.rejects(waitForQuiet(pressure, 4, wait), new RegExp(String.raw`still busy: .*full avg10=${IO_FULL_MARK}\.00`));
  assert.equal(waits.length, 3);
});

test("a disk that turns quiet too late fails with how many looks it stayed quiet and its last figure", async () => {
  const { pressure, waits, wait } = disk([busy, busy, quiet(1), quiet(2)]);
  await assert.rejects(waitForQuiet(pressure, 4, wait), /has not stayed quiet: 2 of 3 quiet looks in a row: .*full avg10=2\.00/);
  assert.equal(waits.length, 3);
});

test("a disk that fills the row at the last look passes", async () => {
  const { pressure, wait } = disk([busy, quiet(1), quiet(2), quiet(3)]);
  assert.match(await waitForQuiet(pressure, 4, wait), /full avg10=3\.00/);
});

test("a look that cannot read the file starts the count again", async () => {
  const { pressure, waits, wait } = disk([quiet(1), quiet(2), "", quiet(3), quiet(4), quiet(4.5)]);
  assert.match(await waitForQuiet(pressure, 60, wait), /full avg10=4\.50/);
  assert.equal(waits.length, 5);
});

test("a pressure file that appears during the wait is read from then on", async () => {
  const pressure = join(temporaryDirectory("pressure-"), "io");
  const appear = async (): Promise<void> => writeFileSync(pressure, quiet(1));
  assert.match(await waitForQuiet(pressure, QUIET_SAMPLES + 1, appear), /full avg10=1\.00/);
});

test("the pressure state calms at the same look as the wait returns", async () => {
  const fulls = [1, IO_FULL_MARK, 2, 3, 4];
  const { pressure, waits, wait } = disk(fulls.map((full) => psiLines(0, full)));
  await waitForQuiet(pressure, 60, wait);
  let state: PressureState = pressureState(sampleWithIo(0, IO_FULL_MARK), null);
  const states = fulls.map((full) => (state = pressureState(sampleWithIo(0, full), state)).state);
  assert.equal(states.indexOf("calm"), waits.length);
});
