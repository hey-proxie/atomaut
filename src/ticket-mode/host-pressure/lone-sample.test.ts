/** HEY-605: a caller that looks once reads the processors twice, and only when the share in use can change what is said */
import assert from "node:assert/strict";
import { test } from "node:test";

import { loneHost, statText } from "./lone-host.test.support.ts";
import type { LoneHost } from "./lone-host.test.support.types.ts";
import { LONE_GAP_MS, takeLoneSample } from "./lone-sample.ts";
import type { SampleSeams } from "./sample.types.ts";
import { pressureState } from "./state.ts";

/** One lone look at `host`, its seams changed by `over`: the sample, the pauses made and the reads of `/proc/stat`. */
async function lookAt(host: LoneHost, over: Partial<SampleSeams> = {}) {
  const made = loneHost(host);
  const pauses: number[] = [];
  const sample = await takeLoneSample({ ...made.seams, ...over }, async (ms) => void pauses.push(ms));
  return { sample, pauses, statReads: made.statReads() };
}

const inUseOf = (sample: Awaited<ReturnType<typeof takeLoneSample>>): number | undefined => ("unavailable" in sample ? undefined : sample.inUse);

test("HEY-605: a quiet host, at the marks' edge too, is not waited for and has its processors read once", async () => {
  const { sample, pauses, statReads } = await lookAt({ load: 16, cpuSome: 39.9 });
  assert.deepEqual([inUseOf(sample), pauses, statReads], [undefined, [], 1]);
});

test("HEY-605: a host that cannot be read is not waited for", async () => {
  const { sample, pauses, statReads } = await lookAt({ load: 53 }, { pressure: async () => { throw new Error("no PSI"); } });
  assert.deepEqual(["unavailable" in sample, pauses, statReads], [true, [], 0]);
});

test("HEY-605: a host with no /proc/stat is not waited for", async () => {
  const absent = await lookAt({ load: 53 }, { processorStat: undefined });
  const refused = await lookAt({ load: 53, processors: [null] });
  assert.deepEqual([inUseOf(absent.sample), absent.pauses, inUseOf(refused.sample), refused.pauses, refused.statReads], [undefined, [], undefined, [], 1]);
});

for (const [what, host] of [["only the load is past the cores", { load: 16.1 }], ["only cpu some is at its mark", { cpuSome: 40 }]] as const) {
  test(`HEY-605: when ${what}, one pause gives the share in use`, async () => {
    const { sample, pauses, statReads } = await lookAt(host);
    assert.deepEqual([inUseOf(sample), pauses, statReads], [0.3, [LONE_GAP_MS], 2]);
  });
}

for (const [what, second] of [["fails", null], ["has a counter that went down", statText(1, 10)], ["counted no time", statText(1000, 10_000)]] as const) {
  test(`HEY-605: a second reading that ${what} leaves the share unknown, and the load reads busy`, async () => {
    const { sample, pauses } = await lookAt({ load: 53, processors: [statText(1000, 10_000), second] });
    assert.ok(!("unavailable" in sample));
    assert.deepEqual([sample.inUse, pauses.length, pressureState(sample, null).state], [undefined, 1, "busy"]);
  });
}
