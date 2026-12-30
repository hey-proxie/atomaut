/** HEY-584: the peaks an earlier release learnt from a waiting shell are dropped when an ask shows them to be under a tenth of what it names */
import assert from "node:assert/strict";
import { test } from "node:test";

import { GB } from "../samples.test.support.ts";
import type { Peak } from "./peaks.types.ts";
import { withoutShellPeaks } from "./shell-peaks.ts";

const peak = (memoryBytes: number, over: Partial<Peak> = {}): Peak => ({ memoryBytes, cores: 0, at: 1, ...over });
const ask = { pid: 1, name: "n", command: "c", memoryBytes: 10 * GB };

test("HEY-584: the unmarked peaks of a key whose largest is under a tenth of what was named are dropped, under both keys", () => {
  const { peaks, dropped } = withoutShellPeaks({ "cmd:n": [peak(GB / 2), peak(GB / 4)], "command:c": [peak(GB / 2)], "cmd:other": [peak(1)] }, ask);
  assert.deepEqual(Object.keys(peaks), ["cmd:other"]);
  assert.deepEqual(dropped.map(({ key, largestBytes }) => [key, largestBytes]), [["cmd:n", GB / 2], ["command:c", GB / 2]]);
});

test("HEY-584: a key with a peak of a tenth or more keeps them all", () => {
  const peaks = { "cmd:n": [peak(GB / 2), peak(GB)] };
  assert.deepEqual(withoutShellPeaks(peaks, ask), { peaks, dropped: [] });
});

test("HEY-584: a marked peak stays however small, and does not save the unmarked ones", () => {
  const { peaks } = withoutShellPeaks({ "cmd:n": [peak(1, { whole: true }), peak(GB / 2)] }, ask);
  assert.deepEqual(peaks, { "cmd:n": [peak(1, { whole: true })] });
  const marked = { "cmd:n": [peak(1, { whole: true })] };
  assert.deepEqual(withoutShellPeaks(marked, ask).dropped, []);
});

test("HEY-584: where the ask and the peak say their jobs, the figures for one job are compared", () => {
  const oneJob = { "cmd:n": [peak(GB / 2, { jobs: 1 })] };
  assert.deepEqual(withoutShellPeaks(oneJob, { ...ask, jobs: 10 }).dropped, []);
  const manyJobs = { "cmd:n": [peak(2 * GB, { jobs: 40 })] };
  assert.equal(withoutShellPeaks(manyJobs, { ...ask, jobs: 10 }).dropped.length, 1);
  assert.deepEqual(withoutShellPeaks(manyJobs, ask).dropped, []);
});

test("HEY-584: a peak that says no jobs is compared as a whole, though the ask says its jobs", () => {
  const { dropped } = withoutShellPeaks({ "cmd:n": [peak(GB / 2)] }, { ...ask, jobs: 10 });
  assert.deepEqual(dropped.map(({ isPerJob, namedBytes }) => [isPerJob, namedBytes]), [[false, 10 * GB]]);
});

test("HEY-584: an ask that names no memory drops nothing", () => {
  const peaks = { "cmd:n": [peak(1)] };
  assert.deepEqual(withoutShellPeaks(peaks, { pid: 1, name: "n" }), { peaks, dropped: [] });
});
