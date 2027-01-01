import assert from "node:assert/strict";
import { test } from "node:test";

import type { Queue } from "./queue/queue-entries-and-outcomes.ts";
import { queueAfter, queuePartsOf } from "./thread-messages.ts";

test("HEY-660: a changed queue is posted as its changed fields alone, and the request thread has the whole of it after", () => {
  const sent = { entries: [], runLog: { "HEY-1": [] }, paused: true, max: 2 } as unknown as Queue;
  const next = { entries: [{ phase: "queued" }], runLog: sent.runLog, max: 2 } as unknown as Queue;
  const parts = queuePartsOf(next, sent);
  assert.deepEqual(parts, { changed: { entries: next.entries }, kept: ["runLog", "max"] });
  const held = structuredClone(sent);
  const after = queueAfter(held, { queueParts: structuredClone(parts) });
  assert.deepEqual(after, next);
  assert.equal(after.runLog, held.runLog, "a field that did not change is the one already held");
  assert.equal(queueAfter(held, {}), held);
  assert.equal(queueAfter(held, { queue: next }), next);
});
