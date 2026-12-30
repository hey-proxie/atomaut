import assert from "node:assert/strict";
import { test } from "node:test";

import { BACKOFF_CEILING_MS, BACKOFF_INITIAL_MS, nextBackoff } from "./back-off.ts";

test("nextBackoff doubles from the initial wait and holds at the ceiling", () => {
  assert.equal(nextBackoff(null), BACKOFF_INITIAL_MS);
  assert.equal(nextBackoff(BACKOFF_INITIAL_MS), 2 * BACKOFF_INITIAL_MS);
  assert.equal(nextBackoff(BACKOFF_CEILING_MS), BACKOFF_CEILING_MS);
  assert.equal(nextBackoff(BACKOFF_CEILING_MS / 2 + 1), BACKOFF_CEILING_MS);
});
