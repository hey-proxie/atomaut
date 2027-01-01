import assert from "node:assert/strict";
import { test } from "node:test";

import { releaseLogin } from "./claude-account/claude-login.ts";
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

test("HEY-660: a field removed from the queue is gone from the request thread's copy", () => {
  const sent = { entries: [], claudeLogin: { at: 1, host: "agents", via: "check" } } as unknown as Queue;
  const next = releaseLogin(sent);
  const after = queueAfter(structuredClone(sent), { queueParts: structuredClone(queuePartsOf(next, sent)) });
  assert.equal(Object.hasOwn(after, "claudeLogin"), false);
  assert.deepEqual(after, next);
});
