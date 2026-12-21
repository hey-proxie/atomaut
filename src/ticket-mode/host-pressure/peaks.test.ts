// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the learner is in memory; the file is in a throwaway folder
/** HEY-143: each run and each named command leaves its memory and CPU peak when its scopes are gone, and the newest peaks say what to expect */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { expectedPeak, expectedPerJob, isUnknownKind, loadPeaks, type Peak, peakLearner, type Peaks, PEAKS_FILE, savePeaks, withPeak } from "./peaks.ts";
import { hostSample, scopeSample } from "./samples.test.support.ts";

const UNIT = "agent-org-run-HEY_1";
const RUN = `${UNIT}-100.scope`;
const COMMAND = `${UNIT}-cmd-200.scope`;

/** A learner that names each run by `run` and knows the one command, and what it was told. */
function learner(run: (unit: string) => string[] = () => ["run:worker:a/x"]) {
  const told: (readonly [readonly string[], Peak])[] = [];
  const see = peakLearner({ run, command: (scope) => (scope === COMMAND ? ["cmd:suite"] : []) }, (keys, peak) => told.push([keys, peak]));
  return { told, see };
}

test("HEY-143: a run's peak is its own scopes, a command's its own, each recorded when it is gone", () => {
  const { told, see } = learner();
  see(hostSample({ at: 0, scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: 1000, cpuUsec: 0 })] }));
  see(hostSample({ at: 5000, scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: 1200, cpuUsec: 5_000_000 }), scopeSample({ unit: UNIT, scope: COMMAND, bytes: 4000, peakBytes: 4500, cpuUsec: 1_000_000 })] }));
  see(hostSample({ at: 10_000, scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: 800, peakBytes: 1200, cpuUsec: 10_000_000 }), scopeSample({ unit: UNIT, scope: COMMAND, bytes: 100, peakBytes: 4500, cpuUsec: 11_000_000 })] }));
  assert.deepEqual(told, []);
  see(hostSample({ at: 15_000, scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: 800, peakBytes: 1200, cpuUsec: 10_000_000 })] }));
  assert.deepEqual(told, [[["cmd:suite"], { memoryBytes: 4500, cores: 2, at: 15_000 }]]);
  see(hostSample({ at: 20_000 }));
  assert.deepEqual(told[1], [["run:worker:a/x"], { memoryBytes: 1200, cores: 0.67, at: 20_000 }]);
});

test("HEY-143: the run scope's own kernel peak counts when it is more than what was seen", () => {
  const { told, see } = learner();
  see(hostSample({ at: 0, scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: 100, peakBytes: 9000 })] }));
  see(hostSample({ at: 5000 }));
  assert.deepEqual(told, [[["run:worker:a/x"], { memoryBytes: 9000, cores: 0, at: 5000 }]]);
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
  const dir = tmpDir("peaks-");
  assert.deepEqual(loadPeaks(dir), {});
  const peaks = withPeak({}, "cmd:suite", peak(1));
  savePeaks(join(dir, "state"), peaks);
  assert.deepEqual(loadPeaks(join(dir, "state")), peaks);
  writeFileSync(join(dir, PEAKS_FILE), "[1,");
  assert.deepEqual(loadPeaks(dir), {});
  writeFileSync(join(dir, PEAKS_FILE), JSON.stringify({ "cmd:a": 5, "cmd:b": [{ memoryBytes: "1", cores: 1, at: 0 }, null], "cmd:c": [peak(2), 7] }));
  assert.deepEqual(loadPeaks(dir), { "cmd:c": [peak(2)] });
});

test("HEY-172: a run's peak leaves out the heavy command it ran, which is recorded under its own key, and so is its CPU time", () => {
  const { told, see } = learner();
  const run = scopeSample({ unit: UNIT, scope: RUN, bytes: 500, peakBytes: 500 });
  see(hostSample({ at: 0, scopes: [{ ...run, cpuUsec: 0 }, scopeSample({ unit: UNIT, scope: COMMAND, bytes: 5000, peakBytes: 5000, cpuUsec: 0 })] }));
  see(hostSample({ at: 10_000, scopes: [{ ...run, cpuUsec: 10_000_000 }, scopeSample({ unit: UNIT, scope: COMMAND, bytes: 5000, peakBytes: 5000, cpuUsec: 40_000_000 })] }));
  see(hostSample({ at: 20_000 }));
  assert.deepEqual(told, [[["run:worker:a/x"], { memoryBytes: 500, cores: 1, at: 20_000 }], [["cmd:suite"], { memoryBytes: 5000, cores: 4, at: 20_000 }]]);
});

const UNKNOWN = "run:worker:unknown/Ticket mode";
const FIVE = [0.3, 0.4, 16.7, 0.5, 13.3];
const keyed = (key: string, memory: readonly number[]): Peaks => memory.reduce((peaks, gb) => withPeak(peaks, key, peak(gb * 1000)), {} as Peaks);

test("HEY-172: a run kind of unknown repository is expected at the median of its newest five peaks, a known one at the largest", () => {
  assert.equal(isUnknownKind(UNKNOWN), true);
  assert.equal(isUnknownKind("run:worker:unknown"), true);
  assert.equal(isUnknownKind("run:worker:control/Ticket mode"), false);
  assert.equal(isUnknownKind("run:writer"), false);
  assert.equal(isUnknownKind("cmd:unknown"), false);
  assert.equal(expectedPeak(keyed(UNKNOWN, FIVE), [UNKNOWN])?.memoryBytes, Math.ceil(0.5 * 1000 * 1.2));
  assert.equal(expectedPeak(keyed("run:worker:control/Ticket mode", FIVE), ["run:worker:control/Ticket mode"])?.memoryBytes, Math.ceil(16.7 * 1000 * 1.2));
});

test("HEY-172: the median of two peaks is their mean, and cmd and role-only keys keep the largest", () => {
  assert.equal(expectedPeak(keyed(UNKNOWN, [1, 3]), [UNKNOWN])?.memoryBytes, Math.ceil(2000 * 1.2));
  assert.equal(expectedPeak(keyed("cmd:unknown", [1, 3, 9]), ["cmd:unknown"])?.memoryBytes, Math.ceil(9000 * 1.2));
  assert.equal(expectedPeak(keyed("run:writer", [1, 3, 9]), ["run:writer"])?.memoryBytes, Math.ceil(9000 * 1.2));
});

test("HEY-246: a command's peak says how many jobs its lease held, and a run's says none", () => {
  const told: (readonly [readonly string[], Peak])[] = [];
  const see = peakLearner({ run: () => ["run:worker:a/x"], command: () => ["cmd:suite"], jobs: (scope) => (scope === COMMAND ? 12 : null) }, (keys, peak) => told.push([keys, peak]));
  see(hostSample({ at: 0, scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: 1 }), scopeSample({ unit: UNIT, scope: COMMAND, bytes: 4000 })] }));
  see(hostSample({ at: 5000, scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: 1 }), scopeSample({ unit: UNIT, scope: COMMAND, bytes: 4000 })] }));
  see(hostSample({ at: 10_000 }));
  assert.deepEqual(told.map(([keys, peak]) => [keys[0], peak.jobs]), [["run:worker:a/x", undefined], ["cmd:suite", 12]]);
});

test("HEY-246: what one job took is the largest of the newest five peaks that name their jobs, with 20% over, and none while no peak does", () => {
  const peak = (memoryBytes: number, jobs?: number): Peak => ({ memoryBytes, cores: 1, at: 0, ...(jobs === undefined ? {} : { jobs }) });
  assert.equal(expectedPerJob({ "cmd:a": [peak(9000)] }, "cmd:a"), null);
  assert.equal(expectedPerJob({}, "cmd:a"), null);
  assert.equal(expectedPerJob({ "cmd:a": [peak(1000, 1), peak(24_000, 12), peak(9000)] }, "cmd:a"), 2400);
});

test("HEY-246: a peaks file written before jobs were kept still loads, and keeps the jobs it has", () => {
  const stateDir = tmpDir("peaks-jobs-");
  writeFileSync(join(stateDir, PEAKS_FILE), JSON.stringify({ "cmd:a": [{ memoryBytes: 1, cores: 1, at: 1 }, { memoryBytes: 2, cores: 1, at: 2, jobs: 3 }, { memoryBytes: 2, cores: 1, at: 2, jobs: "x" }] }));
  assert.deepEqual(loadPeaks(stateDir)["cmd:a"], [{ memoryBytes: 1, cores: 1, at: 1 }, { memoryBytes: 2, cores: 1, at: 2, jobs: 3 }]);
});
