/** HEY-143: each run and each named command leaves its memory and CPU peak when its scopes are gone, and the newest peaks say what to expect */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { bookedBytes } from "../../jobserver/booking/booking.ts";
import type { ScopeSample } from "../sample.types.ts";
import { GB, hostSample, scopeSample } from "../samples.test.support.ts";
import { COMMANDS_KEPT, expectedPeak, expectedPerJob, isUnknownKind, learntKey, loadPeaks, peakLearner, PEAKS_FILE, savePeaks, withPeak } from "./peaks.ts";
import type { KeysOfUnit, Peak, Peaks } from "./peaks.types.ts";

const UNIT = "agent-org-run-HEY_1";
const RUN = `${UNIT}-100.scope`;
const COMMAND = `${UNIT}-cmd-200.scope`;

/** A look at `at` whose command scope has used `seconds` of CPU, with `over` for what else the scope says. */
const commandLook = (at: number, seconds: number, over: Partial<ScopeSample> = {}) => hostSample({ at, scopes: [scopeSample({ unit: UNIT, scope: COMMAND, bytes: 100, cpuUsec: seconds * 1_000_000, ...over })] });

/** The busiest stretch recorded of a command seen at `looks` and then gone. */
function busiestOf(...looks: ReturnType<typeof commandLook>[]): Peak["busiest"] {
  const { told, see } = learner();
  for (const each of looks) see(each);
  see(hostSample({ at: (looks.at(-1)?.at ?? 0) + 5000 }));
  return told[0][1].busiest;
}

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
  assert.deepEqual(told, [[["cmd:suite"], { memoryBytes: 4500, cores: 2, at: 15_000, busiest: { cores: 2, of: 16 } }]]);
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

const peakWithJobs = (memoryBytes: number, jobs?: number): Peak => ({ memoryBytes, cores: 1, at: 0, ...(jobs !== undefined && { jobs }) });

test("HEY-143: the last 20 peaks of a key are kept, and the largest of its last 5, with 20% over, is expected", () => {
  let peaks: Peaks = {};
  for (let n = 1; n <= 25; n++) peaks = withPeak(peaks, "cmd:suite", peak(n === 20 ? 9000 : n * 10, n / 10));
  assert.equal(peaks["cmd:suite"].length, 20);
  assert.equal(peaks["cmd:suite"][0].memoryBytes, 60);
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
  assert.deepEqual(told, [[["run:worker:a/x"], { memoryBytes: 500, cores: 1, at: 20_000 }], [["cmd:suite"], { memoryBytes: 5000, cores: 4, at: 20_000, busiest: { cores: 4, of: 16 } }]]);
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
  const figure = present(expectedPeak(keyed(ROUNDS, [4.9, 9.4, 4.7, 0.2, 8.6]), [ROUNDS]), "the peak expected from the five rounds").memoryBytes;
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

/** The `n`th copy of the break check in the lease whose scope is `lease`, holding `bytes`. */
const copyOf = (lease: string, n: number, bytes: number) => scopeSample({ unit: UNIT, scope: `${lease.slice(0, -".scope".length)}${n}-break-check.scope`, bytes });
const leaseScope = (bytes: number) => scopeSample({ unit: UNIT, scope: COMMAND, bytes });
const OTHER = `${UNIT}-cmd-300.scope`;

test("HEY-520: a break check's peak is the most its own scope and its copies' held together at one look, swap included", () => {
  const told: (readonly [readonly string[], Peak])[] = [];
  const see = peakLearner({ run: () => [], command: (scope) => (scope === COMMAND ? ["cmd:break-check"] : []), jobs: (scope) => (scope === COMMAND ? 2 : null) }, (keys, peak) => { told.push([keys, peak]); });
  see(hostSample({ at: 0, scopes: [leaseScope(200), copyOf(COMMAND, 1, 900), copyOf(COMMAND, 2, 100)] }));
  see(hostSample({ at: 5000, scopes: [leaseScope(200), copyOf(COMMAND, 1, 100), { ...copyOf(COMMAND, 2, 700), swapBytes: 300 }] }));
  see(hostSample({ at: 10_000, scopes: [leaseScope(250), copyOf(COMMAND, 2, 100), copyOf(COMMAND, 3, 800)] }));
  see(hostSample({ at: 15_000 }));
  assert.deepEqual(told, [[["cmd:break-check"], { memoryBytes: 1300, cores: 0, at: 15_000, jobs: 2 }]]);
});

test("HEY-520: the CPU time of a break check's copies counts in its cores", () => {
  const { told, see } = learner();
  const look = (at: number, own: number, copy: number) => hostSample({ at, scopes: [{ ...leaseScope(1), cpuUsec: own }, { ...copyOf(COMMAND, 1, 1), cpuUsec: copy }] });
  see(look(0, 0, 0));
  see(look(10_000, 1_000_000, 30_000_000));
  see(hostSample({ at: 20_000 }));
  assert.deepEqual(told.map(([, { cores }]) => cores), [3.1]);
});

test("HEY-520: after three such peaks a break check is booked at what its copies held, with 20% over", () => {
  let peaks: Peaks = {};
  const see = peakLearner({ run: () => [], command: () => ["cmd:break-check"], jobs: () => 2 }, (keys, peak) => { for (const key of keys) peaks = withPeak(peaks, key, peak); });
  for (const at of [0, 10_000, 20_000]) {
    see(hostSample({ at, scopes: [leaseScope(GB / 4), copyOf(COMMAND, 1, GB / 2), copyOf(COMMAND, 2, GB / 2)] }));
    see(hostSample({ at: at + 5000 }));
  }
  const ask = { pid: 1, name: "break-check", jobs: 2, memoryBytes: 3 * GB, capsApart: true, elastic: true, scope: leaseScope(1).scope };
  assert.equal(bookedBytes(peaks, ask, { jobs: 2, basis: 2 }), Math.ceil((GB / 4 + GB / 2 + GB / 2) * 1.2));
});

test("HEY-520: two break checks of one run each learn only their own copies", () => {
  const { told, see } = twoLeases();
  see(hostSample({ at: 0, scopes: [leaseScope(100), copyOf(COMMAND, 1, 1000), scopeSample({ unit: UNIT, scope: OTHER, bytes: 200 }), copyOf(OTHER, 1, 5000), copyOf(OTHER, 2, 6000)] }));
  see(hostSample({ at: 5000 }));
  assert.deepEqual(told.map(([keys, peak]) => [keys[0], peak.memoryBytes]), [["cmd:one", 1100], ["cmd:two", 11_200]]);
});

test("HEY-520: a copy whose lease's scope is not in the look records nothing, and stays out of its run's peak", () => {
  const { told, see } = learner();
  see(hostSample({ at: 0, scopes: [scopeSample({ unit: UNIT, scope: RUN, bytes: 500 }), copyOf(COMMAND, 1, 9000)] }));
  see(hostSample({ at: 5000 }));
  assert.deepEqual(told.map(([keys, peak]) => [keys[0], peak.memoryBytes]), [["run:worker:a/x", 500]]);
});

/** The jobs a peak names for the lease `name`, holding `held` jobs while `copies` copies of a break check in it run. */
function jobsSaid(held: number | null, copies: number, name: string = "break-check"): number | undefined {
  const told: (number | undefined)[] = [];
  const see = peakLearner({ run: () => [], command: () => [`cmd:${name}`], jobs: () => held }, (_keys, peak) => { told.push(peak.jobs); });
  see(hostSample({ at: 0, scopes: [leaseScope(1), ...Array.from({ length: copies }, (_, n) => copyOf(COMMAND, n, 1))] }));
  see(hostSample({ at: 5000, scopes: [leaseScope(1)] }));
  see(hostSample({ at: 10_000 }));
  return told[0];
}

test("HEY-520: break-check's lease with more cores than copies is learnt by the copy, never by more jobs than it held, and another command's by its jobs", () => {
  assert.deepEqual([jobsSaid(4, 1), jobsSaid(4, 3), jobsSaid(2, 3), jobsSaid(4, 0), jobsSaid(null, 2), jobsSaid(8, 1, "check-changed")], [1, 3, 2, 4, undefined, 8]);
});

/** A learner that knows two commands of one run, {@link COMMAND} and {@link OTHER}. */
function twoLeases() {
  const told: (readonly [readonly string[], Peak])[] = [];
  const names = new Map([[COMMAND, ["cmd:one"]], [OTHER, ["cmd:two"]]]);
  const see = peakLearner({ run: () => [], command: (scope) => names.get(scope) ?? [] }, (keys, peak) => { told.push([keys, peak]); });
  return { told, see };
}

test("HEY-581: a command keeps the most cores it used between two looks, with the quota it had then", () => {
  const looks = [commandLook(0, 0, { quota: 11 }), commandLook(5000, 25, { quota: 8 }), commandLook(10_000, 30, { quota: 4 })];
  assert.deepEqual(busiestOf(...looks), { cores: 5, of: 8 });
});

test("HEY-581: a scope with no quota could use the host's cores, and a stretch its quota stopped says so", () => {
  assert.deepEqual(busiestOf(commandLook(0, 0), commandLook(5000, 10)), { cores: 2, of: 16 });
  assert.deepEqual(busiestOf(commandLook(0, 0, { quota: 4 }), commandLook(5000, 10, { quota: 4, throttledShare: 0.5 })), { cores: 2, of: 4, held: true });
});

test("HEY-581: a gap under 4.5 seconds is counted with the next, so it shows no peak that was none", () => {
  assert.deepEqual(busiestOf(commandLook(0, 0), commandLook(1000, 8), commandLook(5000, 10)), { cores: 2, of: 16 });
  assert.deepEqual(busiestOf(commandLook(0, 0), commandLook(4500, 9)), { cores: 2, of: 16 });
});

test("HEY-581: a run seen once or for under 4.5 seconds, and a command with parts of its own, have no figure", () => {
  assert.equal(busiestOf(commandLook(0, 0)), undefined);
  assert.equal(busiestOf(commandLook(0, 0), commandLook(4000, 8)), undefined);
  const part = scopeSample({ unit: UNIT, scope: `${UNIT}-cmd-2001-break-check.scope`, bytes: 100, cpuUsec: 0 });
  const whole = commandLook(5000, 10);
  assert.equal(busiestOf(commandLook(0, 0), { ...whole, scopes: [...whole.scopes, part] }), undefined);
});

test("HEY-581: the busiest stretch is read back from the file, one that is no record is left out, and an earlier file loads", async () => {
  const stateDirectory = temporaryDirectory("peaks-");
  const kept = { ...peak(100), busiest: { cores: 2, of: 4 } };
  await savePeaks(stateDirectory, { "cmd:suite": [peak(1), kept, { ...peak(2), busiest: { cores: 2, of: 0 } }, { ...peak(3), busiest: { of: 4 } as never }] });
  assert.deepEqual(loadPeaks(stateDirectory)["cmd:suite"], [peak(1), kept]);
});

test("HEY-610: a peak of 0 bytes is not learnt, and one on file is dropped as it is read", async () => {
  const learnt = withPeak({}, "cmd:lint", peak(5));
  assert.equal(withPeak(learnt, "cmd:lint", peak(0)), learnt);
  assert.deepEqual(withPeak({}, "cmd:lint", peak(0)), {});
  const stateDirectory = temporaryDirectory("peaks-");
  await savePeaks(stateDirectory, { "cmd:lint": [peak(0), peak(7)], "cmd:none": [peak(0)] });
  assert.deepEqual(loadPeaks(stateDirectory), { "cmd:lint": [peak(7)] });
});
