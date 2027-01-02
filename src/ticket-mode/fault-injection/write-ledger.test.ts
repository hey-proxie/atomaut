/** What the ledger records of each write, which is what makes two writes one action made twice or two. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { codeHostPurposes, recordWrites, trackerPurposes } from "./write-ledger.ts";
import type { ExternalWrite } from "./write-ledger.types.ts";

const URL = "https://github.com/fixture/app/pull/1";

test("a state move is a write only when it moved the ticket, and a move after a restore is a new one", async () => {
  let moved: string | null = "Todo";
  const tracker = { moveToWorkingState: async (_key: string) => ({ moved }), restoreState: async (_key: string) => {} };
  const writes: ExternalWrite[] = [];
  recordWrites(tracker, trackerPurposes(), writes);
  await tracker.moveToWorkingState("FIX-1");
  await tracker.restoreState("FIX-1");
  await tracker.moveToWorkingState("FIX-1");
  moved = null;
  await tracker.moveToWorkingState("FIX-1");
  assert.deepEqual(writes.map(({ purpose }) => purpose), ["move to its working state after 0 restores", "move to its working state after 1 restores"]);
});

test("a write on the code host names its action, its address and the state it answers, so a hold and its release differ", () => {
  const host = { rerunRuns: (_urls: string[]) => {}, holdFromQueue: (..._call: [url: string, isOn: boolean]) => {} };
  const writes: ExternalWrite[] = [];
  recordWrites(host, codeHostPurposes({ keyOf: () => "FIX-1", stateOf: () => "head a" }), writes);
  host.rerunRuns([URL]);
  host.holdFromQueue(URL, true);
  host.holdFromQueue(URL, false);
  assert.deepEqual(writes, [`rerun runs ${URL} at head a`, `hold from the merge queue ${URL} at head a`, `release to the merge queue ${URL} at head a`].map((purpose) => ({ key: "FIX-1", purpose })));
});

test("HEY-694: the reason label of a hold is one write for each change, so two labels differ", () => {
  const host = { labelHoldReason: (..._call: [url: string, change: object]) => {} };
  const writes: ExternalWrite[] = [];
  recordWrites(host, codeHostPurposes({ keyOf: () => "FIX-1", stateOf: () => "head a" }), writes);
  host.labelHoldReason(URL, { put: "waits for review" });
  host.labelHoldReason(URL, { put: "worker stopped" });
  assert.deepEqual(writes.map(({ purpose }) => purpose), ["waits for review", "worker stopped"].map((put) => `label the reason of its hold {"put":"${put}"} ${URL} at head a`));
});
