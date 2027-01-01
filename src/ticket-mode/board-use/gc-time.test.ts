/** HEY-677: garbage collection is added up by kind */
import assert from "node:assert/strict";
import { constants } from "node:perf_hooks";
import { test } from "node:test";

import { collectionTimes } from "./gc-time.ts";

test("each collection is added to its kind, in seconds", () => {
  const times = collectionTimes();
  times.add({ duration: 500, detail: { kind: constants.NODE_PERFORMANCE_GC_MINOR } });
  times.add({ duration: 250, detail: { kind: constants.NODE_PERFORMANCE_GC_MINOR } });
  times.add({ duration: 1000, detail: { kind: constants.NODE_PERFORMANCE_GC_MAJOR } });
  times.add({ duration: 100, detail: { kind: constants.NODE_PERFORMANCE_GC_INCREMENTAL } });
  times.add({ duration: 200, detail: { kind: constants.NODE_PERFORMANCE_GC_WEAKCB } });
  times.add({ duration: 300 });
  assert.deepEqual(times.seconds(), { minor: 0.75, major: 1, incremental: 0.1, weakcb: 0.2, other: 0.3 });
});
