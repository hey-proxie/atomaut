/** HEY-451: the share of the processors in use, from `/proc/stat` over the last looks */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseProcessorStat, percentOf, processorWatch } from "./processor-use.ts";
import { hostSample } from "./samples.test.support.ts";

test("HEY-451: iowait is idle, steal is in use, and guest time is not counted twice", () => {
  assert.deepEqual(parseProcessorStat("cpu  10 20 30 40 50 60 70 80 90 100\ncpu0 1 1 1 1 1 1 1 1 1 1\nprocs_running 7\n"), { ticks: { busy: 270, total: 360 }, runnable: 7 });
});

test("HEY-451: a text with no whole cpu line gives nothing, and one with no procs_running no count", () => {
  assert.equal(parseProcessorStat("intr 1\n"), null);
  assert.equal(parseProcessorStat("cpu  1 2 3\n"), null);
  assert.equal(parseProcessorStat("cpu  1 0 0 1 0 0 0 0\n")?.runnable, null);
});

/** The share a watch gives at each of `looks`: seconds on the clock, and the busy and total ticks by then, or null for a look that could not read them. */
function sharesOver(looks: readonly (readonly [number, readonly [number, number] | null])[]): (number | undefined)[] {
  const watch = processorWatch();
  return looks.map(([at, ticks]) => watch(hostSample({ at: at * 1000, ...(ticks === null ? {} : { processors: { busy: ticks[0], total: ticks[1] } }) })).inUse);
}

test("HEY-451: there is no share until the host has been seen twice", () => {
  assert.deepEqual(sharesOver([[0, [50, 100]], [5, [80, 200]]]), [undefined, 0.3]);
});

test("HEY-451: only the last 15 seconds count", () => {
  assert.deepEqual(sharesOver([[0, [0, 0]], [15, [100, 100]], [20, [100, 200]], [35, [100, 300]]]), [undefined, 1, 0, 0]);
});

test("HEY-451: a counter that goes down, and a look that could not read, start again", () => {
  assert.deepEqual(sharesOver([[0, [500, 1000]], [5, [1, 10]], [10, [2, 20]]]), [undefined, undefined, 0.1]);
  assert.deepEqual(sharesOver([[0, [0, 0]], [5, null], [10, [5, 10]]]), [undefined, undefined, undefined]);
});

test("HEY-451: a share is said rounded down", () => {
  assert.deepEqual([percentOf(0.7999), percentOf(0.8), percentOf(0.58)], [79, 80, 58]);
});
