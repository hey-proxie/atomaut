/** HEY-605: the estimate of a board that does not answer judges a run held to its own cores by the share of the processors in use */
import assert from "node:assert/strict";
import { test } from "node:test";

import { confinedHost } from "../../host-pressure/host-readings/lone-host.test.support.ts";
import { localBudget } from "./share-seams.ts";

const estimateAt = (share: number) => localBudget(confinedHost(share).fresh(), async () => {});

test("HEY-605: with 30% of the processors in use, a held run's load leaves the estimate calm and unnamed", async () => {
  const { state, reason } = await estimateAt(0.3);
  assert.equal(state, "calm");
  assert.doesNotMatch(reason, /load/);
});

test("HEY-605: with 90% of them in use, the estimate is busy for the load and the share", async () => {
  const { state, reason } = await estimateAt(0.9);
  assert.equal(state, "busy");
  assert.match(reason, /load 53\.0 past 16 cores with 90% of the processors in use/);
});
