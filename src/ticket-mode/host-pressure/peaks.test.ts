/** HEY-143: each run and each named command leaves its memory and CPU peak when its scopes are gone, and the newest peaks say what to expect */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { expectedPeak, expectedPerJob, isUnknownKind, loadPeaks, peakLearner, PEAKS_FILE, savePeaks, withPeak, COMMANDS_KEPT, learntKey } from "./peaks.ts";
import type { Peak, Peaks } from "./peaks.types.ts";
import { hostSample, scopeSample } from "./samples.test.support.ts";
import type { KeysOfUnit } from "./peaks.types.ts";

const UNIT = "agent-org-run-HEY_1";
const RUN = `${UNIT}-100.scope`;
const COMMAND = `${UNIT}-cmd-200.scope`;

/** A learner that names each run by `run` and knows the one command, and what it was told. */
function learner(run: KeysOfUnit = () => ["run:worker:a/x"]) {
  const told: (readonly [readonly string[], Peak])[] = [];
  const see = peakLearner({ run, command: (scope) => (scope === COMMAND ? ["cmd:suite"] : []) }, (keys, peak) => { told.push([keys, peak]); });
  return { told, see };
}

test("HEY-143: a run's peak is its own scopes, a command's its own, each recorded when it is gone", () => {
  const { told, see } = learner();
  see(hostSample({ at: 0, scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: 1000, cpuUsec: 0 })] }));
  see(hostSample({ at: 5000, scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: 1200, cpuUsec: 5_000_000 }), scopeSample({ unit: UNIT, scope: COMMAND, bytes: 4500, cpuUsec: 1_000_000 })] }));
  see(hostSample({ at: 10_000, scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: 800, cpuUsec: 10_000_000 }), scopeSample({ unit: UNIT, scope: COMMAND, bytes: 100, cpuUsec: 11_000_000 })] }));
  assert.deepEqual(told, []);
  see(hostSample({ at: 15_000, scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: 800, cpuUsec: 10_000_000 })] }));
  assert.deepEqual(told, [[["cmd:suite"], { memoryBytes: 4500, cores: 2, at: 15_000 }]]);
  see(hostSample({ at: 20_000 }));
  assert.deepEqual(told[1], [["run:worker:a/x"], { memoryBytes: 1200, cores: 0.67, at: 20_000 }]);
});

test("HEY-290: two scopes of one run that peak at different looks give the largest single look, not their sum, and swap counts", () => {
  const { told, see } = learner();
  const look = (at: number, first: number, second: number) => hostSample({ at, scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: first }), scopeSample({ unit: UNIT, scope: `${UNIT}-101.scope`, bytes: second, swapBytes: 30 })] });
  see(look(0, 900, 100));
  see(look(5000, 100, 700));
  see(hostSample({ at: 10_000 }));
  assert.deepEqual(told, [[["run:worker:a/x"], { memoryBytes: 1030, cores: 0, at: 10_000 }]]);
});

test("HEY-290: a command's peak counts what it has swapped out", () => {
  const { told, see } = learner();
  see(hostSample({ at: 0, scopes: [scopeSample({ unit: UNIT, scope: COMMAND, bytes: 100, swapBytes: 900 })] }));
  see(hostSample({ at: 5000 }));
  assert.deepEqual(told, [[["cmd:suite"], { memoryBytes: 1000, cores: 0, at: 5000 }]]);
});

test("HEY-143: a run the queue cannot name yet is asked again, and one never named is not recorded", () => {
  const names: string[][] = [[], ["run:worker:a"]];
  const late = learner(() => names.shift() ?? []);
  late.see(hostSample({ at: 0, scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: 1 })] }));
  late.see(hostSample({ at: 5000, scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: 1 })] }));
  late.see(hostSample({ at: 10_000 }));
  assert.deepEqual(late.told.map(([keys]) => keys), [["run:worker:a"]]);
  const never = learner(() => []);
  never.see(hostSample({ scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: 1 })] }));
  never.see(hostSample());
  assert.deepEqual(never.told, []);
});

const peak = (memoryBytes: number, cores: number = 1): Peak => ({ memoryBytes, cores, at: 0 });

const peakWithJobs = (memoryBytes: number, jobs?: number): Peak => ({ memoryBytes, cores: 1, at: 0, ...(jobs === undefined ? {} : { jobs }) });

test("HEY-143: the last 20 peaks of a key are kept, and the largest of its last 5, with 20% over, is expected", () => {
  let peaks: Peaks = {};
  for (let n = 1; n <= 25; n++) peaks = withPeak(peaks, "cmd:suite", peak(n === 20 ? 9000 : n * 10, n / 10));
  assert.equal(peaks["cmd:suite"]!.length, 20);
  assert.equal(peaks["cmd:suite"]![0]!.memoryBytes, 60);
  assert.deepEqual(expectedPeak(peaks, ["cmd:suite"]), { memoryBytes: 300, cores: 2.5 * 1.2, samples: 5 });
});

test("HEY-143: several keys give the largest, and keys with no history give nothing", () => {
  const peaks = withPeak(withPeak({}, "run:worker:a/x", peak(100)), "run:worker:a/y", peak(500, 2));
  assert.deepEqual(expectedPeak(peaks, ["run:worker:a/x", "run:worker:a/y", "none"]), { memoryBytes: 600, cores: 2.4, samples: 2 });
  assert.equal(expectedPeak(peaks, ["none"]), null);
});

test("HEY-143: the peaks are written to the state directory and read back; a missing or torn file is no history", () => {
  const directory = temporaryDirectory("peaks-");
  assert.deepEqual(loadPeaks(directory), {});
  const peaks = withPeak({}, "cmd:suite", peak(1));
  savePeaks(join(directory, "state"), peaks);
  assert.deepEqual(loadPeaks(join(directory, "state")), peaks);
  writeFileSync(join(directory, PEAKS_FILE), "[1,");
  assert.deepEqual(loadPeaks(directory), {});
  writeFileSync(join(directory, PEAKS_FILE), JSON.stringify({ "cmd:a": 5, "cmd:b": [{ memoryBytes: "1", cores: 1, at: 0 }, null], "cmd:c": [peak(2), 7] }));
  assert.deepEqual(loadPeaks(directory), { "cmd:c": [peak(2)] });
});

test("HEY-172: a run's peak leaves out the heavy command it ran, which is recorded under its own key, and so is its CPU time", () => {
  const { told, see } = learner();
  const run = scopeSample({ unit: UNIT, scope: RUN, bytes: 500 });
  see(hostSample({ at: 0, scopes: [{ ...run, cpuUsec: 0 }, scopeSample({ unit: UNIT, scope: COMMAND, bytes: 5000, cpuUsec: 0 })] }));
  see(hostSample({ at: 10_000, scopes: [{ ...run, cpuUsec: 10_000_000 }, scopeSample({ unit: UNIT, scope: COMMAND, bytes: 5000, cpuUsec: 40_000_000 })] }));
  see(hostSample({ at: 20_000 }));
  assert.deepEqual(told, [[["run:worker:a/x"], { memoryBytes: 500, cores: 1, at: 20_000 }], [["cmd:suite"], { memoryBytes: 5000, cores: 4, at: 20_000 }]]);
});

const UNKNOWN = "run:worker:unknown/Ticket mode";
const FIVE = [0.3, 0.4, 16.7, 0.5, 13.3];
const keyed = (key: string, memory: readonly number[]): Peaks => {
  let peaks: Peaks = {};
  for (const gb of memory) peaks = withPeak(peaks, key, peak(gb * 1000));
  return peaks;
};

test("HEY-172: a run kind of unknown repository is expected at the median of its newest five peaks, a known one at the second largest", () => {
  assert.equal(isUnknownKind(UNKNOWN), true);
  assert.equal(isUnknownKind("run:worker:unknown"), true);
  assert.equal(isUnknownKind("run:worker:control/Ticket mode"), false);
  assert.equal(isUnknownKind("run:writer"), false);
  assert.equal(isUnknownKind("cmd:unknown"), false);
  assert.equal(expectedPeak(keyed(UNKNOWN, FIVE), [UNKNOWN])?.memoryBytes, Math.ceil(0.5 * 1000 * 1.2));
  assert.equal(expectedPeak(keyed("run:worker:control/Ticket mode", FIVE), ["run:worker:control/Ticket mode"])?.memoryBytes, Math.ceil(13.3 * 1000 * 1.2));
});

test("HEY-172: the median of two peaks is their mean, and cmd keys keep the largest", () => {
  assert.equal(expectedPeak(keyed(UNKNOWN, [1, 3]), [UNKNOWN])?.memoryBytes, Math.ceil(2000 * 1.2));
  assert.equal(expectedPeak(keyed("cmd:unknown", [1, 3, 9]), ["cmd:unknown"])?.memoryBytes, Math.ceil(9000 * 1.2));
  assert.equal(expectedPeak(keyed("run:writer", [1, 3, 9]), ["run:writer"])?.memoryBytes, Math.ceil(3000 * 1.2));
});

test("HEY-246: a command's peak says how many jobs its lease held, and a run's says none", () => {
  const told: (readonly [readonly string[], Peak])[] = [];
  const see = peakLearner({ run: () => ["run:worker:a/x"], command: () => ["cmd:suite"], jobs: (scope) => (scope === COMMAND ? 12 : null) }, (keys, peak) => { told.push([keys, peak]); });
  see(hostSample({ at: 0, scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: 1 }), scopeSample({ unit: UNIT, scope: COMMAND, bytes: 4000 })] }));
  see(hostSample({ at: 5000, scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: 1 }), scopeSample({ unit: UNIT, scope: COMMAND, bytes: 4000 })] }));
  see(hostSample({ at: 10_000 }));
  assert.deepEqual(told.map(([keys, peak]) => [keys[0], peak.jobs]), [["run:worker:a/x", undefined], ["cmd:suite", 12]]);
});

test("HEY-246: what one job took is the largest of the newest five peaks that name their jobs, with 20% over, and none while no peak does", () => {
  assert.equal(expectedPerJob({ "cmd:a": [peakWithJobs(9000)] }, "cmd:a"), null);
  assert.equal(expectedPerJob({}, "cmd:a"), null);
  assert.equal(expectedPerJob({ "cmd:a": [peakWithJobs(1000, 1), peakWithJobs(24_000, 12), peakWithJobs(9000)] }, "cmd:a"), 2400);
});

test("HEY-246: a peaks file written before jobs were kept still loads, and keeps the jobs it has", () => {
  const stateDirectory = temporaryDirectory("peaks-jobs-");
  writeFileSync(join(stateDirectory, PEAKS_FILE), JSON.stringify({ "cmd:a": [{ memoryBytes: 1, cores: 1, at: 1 }, { memoryBytes: 2, cores: 1, at: 2, jobs: 3 }, { memoryBytes: 2, cores: 1, at: 2, jobs: "x" }] }));
  assert.deepEqual(loadPeaks(stateDirectory)["cmd:a"], [{ memoryBytes: 1, cores: 1, at: 1 }, { memoryBytes: 2, cores: 1, at: 2, jobs: 3 }]);
});

const KEY = "run:worker:a/x";

test("HEY-290: one heavy run of five does not set a run's figure, two do, and cores are picked the same way", () => {
  assert.equal(expectedPeak(keyed(KEY, [1, 1, 12, 1, 7]), [KEY])?.memoryBytes, 7000 * 1.2);
  assert.equal(expectedPeak(keyed(KEY, [1, 12, 1, 12, 1]), [KEY])?.memoryBytes, 12_000 * 1.2);
  let cores: Peaks = {};
  for (const each of [1, 8, 2]) cores = withPeak(cores, KEY, peak(1, each));
  assert.equal(expectedPeak(cores, [KEY])?.cores, 2 * 1.2);
});

test("HEY-290: a run with fewer than three peaks is expected at its largest", () => {
  assert.equal(expectedPeak(keyed(KEY, [1, 12]), [KEY])?.memoryBytes, 12_000 * 1.2);
});

test("HEY-290: two keys that share one heavy run do not count it twice", () => {
  const other = "run:worker:a/y";
  let peaks: Peaks = {};
  for (const gb of [1, 12, 2]) peaks = withPeak(withPeak(peaks, KEY, peak(gb * 1000)), other, peak(gb * 1000));
  assert.equal(expectedPeak(peaks, [KEY, other])?.memoryBytes, 2000 * 1.2);
  assert.equal(expectedPeak(peaks, [KEY, other])?.samples, 3, "nor is one run counted as two in the words of a wait");
});

test("HEY-290: the peaks learnt from memory.peak are not read, and are removed once the new file is saved", async () => {
  const directory = temporaryDirectory("peaks-old-");
  writeFileSync(join(directory, "resource-peaks.json"), JSON.stringify({ "cmd:a": [peak(1)] }));
  assert.deepEqual(loadPeaks(directory), {});
  await savePeaks(directory, {});
  assert.equal(existsSync(join(directory, "resource-peaks.json")), false);
});

const ROUNDS = "run:round:a/x";

test("HEY-450: one or two heavy rounds of five leave a round's figure at the median, for memory and for cores", () => {
  assert.equal(expectedPeak(keyed(ROUNDS, [1, 2, 12, 3, 2]), [ROUNDS])?.memoryBytes, 2000 * 1.2);
  assert.equal(expectedPeak(keyed(ROUNDS, [1, 12, 2, 12, 3]), [ROUNDS])?.memoryBytes, 3000 * 1.2);
  let cores: Peaks = {};
  for (const each of [1, 8, 2, 8, 1]) cores = withPeak(cores, ROUNDS, peak(1, each));
  assert.equal(expectedPeak(cores, [ROUNDS])?.cores, 2 * 1.2);
});

test("HEY-450: a round kind with one or two peaks has no history, and with three it has", () => {
  assert.equal(expectedPeak(keyed(ROUNDS, [12]), [ROUNDS]), null);
  assert.equal(expectedPeak(keyed(ROUNDS, [1, 12]), [ROUNDS]), null);
  assert.equal(expectedPeak(keyed(ROUNDS, [1, 12, 2]), [ROUNDS])?.memoryBytes, 2000 * 1.2);
});

test("HEY-450: with two labels a round key with too few peaks is passed over, and the other counts", () => {
  const other = "run:round:a/y";
  const peaks = { ...keyed(ROUNDS, [12, 12]), ...keyed(other, [1, 2, 3]) };
  assert.deepEqual(expectedPeak(peaks, [ROUNDS, other]), { memoryBytes: 2000 * 1.2, cores: 1.2, samples: 3 });
});

test("HEY-450: the five peaks that held HEY-439's round at 10.3 GB ask for 5.9 GB", () => {
  const figure = expectedPeak(keyed(ROUNDS, [4.9, 9.4, 4.7, 0.2, 8.6]), [ROUNDS])!.memoryBytes;
  assert.equal(figure, Math.ceil(4900 * 1.2));
});

test("HEY-467: of 301 commands the 300 measured last are kept, and no other kind of key is dropped", () => {
  let peaks: Peaks = withPeak({}, KEY, { memoryBytes: 1, cores: 1, at: 0 });
  for (let at = 1; at <= COMMANDS_KEPT + 1; at += 1) peaks = withPeak(peaks, learntKey(`c${at}`), { memoryBytes: 1, cores: 1, at });
  assert.equal(Object.keys(peaks).length, COMMANDS_KEPT + 1);
  assert.deepEqual([peaks[learntKey("c1")], peaks[learntKey("c2")]?.length, peaks[KEY]?.length], [undefined, 1, 1]);
});

test("HEY-490: peaks whose old file cannot be removed reject the save, for the caller to say", async () => {
  const directory = temporaryDirectory("peaks-");
  mkdirSync(join(directory, "resource-peaks.json"));
  await assert.rejects(savePeaks(directory, {}), /EISDIR/);
});
