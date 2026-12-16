// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the learner is in memory; the file is in a throwaway folder
/** HEY-143: each run and each named command leaves its memory and CPU peak when its scopes are gone, and the newest peaks say what to expect */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { expectedPeak, loadPeaks, type Peak, peakLearner, type Peaks, PEAKS_FILE, savePeaks, withPeak } from "./peaks.ts";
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

test("HEY-143: a run's peak is all its scopes together, a command's its own, each recorded when it is gone", () => {
  const { told, see } = learner();
  see(hostSample({ at: 0, scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: 1000, cpuUsec: 0 })] }));
  see(hostSample({ at: 5000, scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: 1200, cpuUsec: 5_000_000 }), scopeSample({ unit: UNIT, scope: COMMAND, bytes: 4000, peakBytes: 4500, cpuUsec: 1_000_000 })] }));
  see(hostSample({ at: 10_000, scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: 800, peakBytes: 1200, cpuUsec: 10_000_000 }), scopeSample({ unit: UNIT, scope: COMMAND, bytes: 100, peakBytes: 4500, cpuUsec: 11_000_000 })] }));
  assert.deepEqual(told, []);
  see(hostSample({ at: 15_000, scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: 800, peakBytes: 1200, cpuUsec: 10_000_000 })] }));
  assert.deepEqual(told, [[["cmd:suite"], { memoryBytes: 4500, cores: 2, at: 15_000 }]]);
  see(hostSample({ at: 20_000 }));
  assert.deepEqual(told[1], [["run:worker:a/x"], { memoryBytes: 5200, cores: 1.33, at: 20_000 }]);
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
