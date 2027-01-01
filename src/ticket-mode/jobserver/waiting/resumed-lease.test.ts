/** HEY-655: a fixed lease that is made a wide one keeps its memory, and takes the size it is made wide at */
import assert from "node:assert/strict";
import { test } from "node:test";

import { GB } from "../../host-pressure/samples.test.support.ts";
import type { Lease } from "../index.types.ts";
import { resumedAs } from "./resumed-lease.ts";

const BOOKED: Lease = { id: "a", unit: null, name: "replay", jobs: 3, memoryBytes: 6 * GB, pid: 1, at: 0, baselineBytes: 0 };

test("HEY-655: a lease booked again with fewer cores than it had may grow back to what it had, with the memory of each job it holds", () => {
  const { elastic, mostJobs, memoryBytes } = resumedAs(BOOKED, { had: 8, least: 3 });
  assert.deepEqual([elastic?.most, elastic?.startedJobs, elastic?.perJobBytes, mostJobs, memoryBytes], [8, 8, 0.75 * GB, 8, 6 * GB]);
});
