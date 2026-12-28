/** HEY-530: what a merged end records on the finished run, and when it starts no refresh. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { refreshAfterMergedEnd } from "./merged-end-refresh.ts";

const URL = "https://github.com/o/r/pull/1";

/** A context that holds the one `run`, the number of refreshes it started, and what it then holds. */
function ended(run: object) {
  let queue = { entries: [{ ticket: { key: "A-1" }, ...run }] } as unknown as Queue;
  const context = { now: () => 5, store: { get: () => queue, set: (next: Queue) => { queue = next; } } } as unknown as PoolContext;
  let refreshes = 0;
  refreshAfterMergedEnd(context, "A-1", { urls: [URL], refresh: async () => { refreshes += 1; } });
  return { refreshes, states: queue.entries[0].pullStates };
}

test("HEY-530: a finished run has its merged pull request recorded and one refresh started", () => {
  assert.deepEqual(ended({ phase: "finished" }), { refreshes: 1, states: { [URL]: "merged" } });
});

test("HEY-530: no refresh for a run that is not finished, or whose merge is recorded already", () => {
  assert.equal(ended({ phase: "queued" }).refreshes, 0);
  assert.equal(ended({ phase: "finished", pullStates: { [URL]: "merged" } }).refreshes, 0);
});
