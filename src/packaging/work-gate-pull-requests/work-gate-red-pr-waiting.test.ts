/**
 * The idle nudge for a red pull request waits where the order does: an open `blockedBy` edge is data the org already reads, and a nudge that told the holder to fix what its row is blocked on would contradict it.
 */
import { test } from "node:test";
import { isWaitingRed } from "../../pulls/red-pr.ts";
import assert from "node:assert/strict";

const HEAD_A = "a5b63eaf00000000000000000000000000000000";
const HEAD_B = "b6c74fb000000000000000000000000000000000";
test("isWaitingRed: absent is not equal -- no stamp, no edges, no remembered head, or a different head excuses nothing", () => {
  const stamp = { edges: [4525], head: HEAD_A };
  assert.equal(isWaitingRed({ headRefOid: HEAD_A, waitingOn: stamp }), true);
  assert.equal(isWaitingRed({ headRefOid: HEAD_A }), false);
  assert.equal(isWaitingRed({ headRefOid: HEAD_A, waitingOn: { ...stamp, edges: [] } }), false);
  assert.equal(isWaitingRed({ headRefOid: HEAD_A, waitingOn: { edges: [4525] } }), false);
  assert.equal(isWaitingRed({ headRefOid: HEAD_B, waitingOn: stamp }), false);
  assert.equal(isWaitingRed({ waitingOn: { edges: [4525], head: "" } }), false, "two empty heads are not the same head");
});
