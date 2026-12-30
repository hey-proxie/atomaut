import assert from "node:assert/strict";
import { test } from "node:test";

import { claimedRowOf } from "./claim.ts";

const SESSION = "worker-agent-org-853";
const TRACKERS = [{ key: "", repo: "a11ign/a11ign" }, { key: "agent-org", repo: "a11ign/agent-org" }];
const REPO = "a11ign/agent-org";

test("claimedRowOf: the first tracker's row, another tracker's, and the names that are none", () => {
  assert.deepEqual(claimedRowOf("worker-4202", TRACKERS), { key: "", row: 4202, repo: "a11ign/a11ign" });
  assert.deepEqual(claimedRowOf(SESSION, TRACKERS), { key: "agent-org", row: 853, repo: REPO });
  assert.equal(claimedRowOf("worker-capture-2407", TRACKERS), null, "an undeclared key");
  assert.equal(claimedRowOf("worker-agent-org", TRACKERS), null, "no row number");
  assert.equal(claimedRowOf("worker-agent-org-7-853", TRACKERS), null, "a key that ends in digits parses two ways, so it is none");
});
