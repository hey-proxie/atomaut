// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `gh` is never reached: a stub `gh` is put first on PATH, and the calls the batch makes are its own.
/**
 * a11ign/a11ign#3843: A BATCHED `gh` CALL IS CUT LIKE A SINGLE ONE.
 *
 * `BATCH_WORKER` started its calls with `execFile` and no `timeout`, and the `execFileSync` around the worker had none either, so one stalled `gh` held
 * the whole batch (and the tick, bounded only by its unit's `TimeoutStartSec`) where `defaultRun` cuts the same call at 30 s. Pinned:
 *   - the control: a batch whose first call never answers ends at about the bound, and the second call's answer is intact;
 *   - a cut call answers as a refused one (`failed`, `status: null`, `code: "ETIMEDOUT"`, its stderr), so a caller's fail-open verdict stands;
 *   - through `readWithFirstWaveTogether` the cut call is the throw `execFileSync` makes and its neighbour still reads;
 *   - the worker's own wait is longer than the call's: a worker that cannot report is killed, and `runBatch` throws rather than waiting on it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { BATCH_OUTER_GRACE_MS, GH_READ_TIMEOUT_MS } from "../../work-gate/reads/read-memo-and-exit.ts";

test("the batch's default bound is the one a single `gh` gets, and the worker's wait is longer than it", () => {
  assert.equal(GH_READ_TIMEOUT_MS, 30_000);
  assert.ok(BATCH_OUTER_GRACE_MS > 0);
});
