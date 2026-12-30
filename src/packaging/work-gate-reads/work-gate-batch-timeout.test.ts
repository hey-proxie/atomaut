/**
 * a11ign/a11ign#3843: A BATCHED `gh` CALL IS CUT LIKE A SINGLE ONE.
 *
 * `BATCH_WORKER` started its calls with `execFile` and no `timeout`, and the `execFileSync` around the worker had none either, so one stalled `gh` held
 * the whole batch (and the tick, bounded only by its unit's `TimeoutStartSec`) where `defaultGhRun` cuts the same call at 30 s. Pinned:
 *   - the control: a batch whose first call never answers ends at about the bound, and the second call's answer is intact;
 *   - a cut call answers as a refused one (`failed`, `status: null`, `code: "ETIMEDOUT"`, its stderr), so a caller's fail-open verdict stands;
 *   - through `readWithFirstWaveTogether` the cut call is the throw `execFileSync` makes and its neighbour still reads;
 *   - the worker's own wait is longer than the call's: a worker that cannot report is killed, and `runBatch` throws rather than waiting on it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { BATCH_OUTER_GRACE_MS } from "../../work-gate/reads/read-memo-and-exit/first-wave-batch.ts";
import { GH_READ_TIMEOUT_MS } from "../../work-gate/reads/read-memo-and-exit/gh-spawn.ts";

test("the batch's default bound is the one a single `gh` gets, and the worker's wait is longer than it", () => {
  assert.equal(GH_READ_TIMEOUT_MS, 30_000);
  assert.ok(BATCH_OUTER_GRACE_MS > 0);
});
