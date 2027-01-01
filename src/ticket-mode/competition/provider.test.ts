import assert from "node:assert/strict";
import { test } from "node:test";

import { isModelRefused, isProviderLost } from "./provider.ts";

test("HEY-641: a provider that does not answer or will not serve the account is a lost builder, and a failed build is not", () => {
  const lost = ["API Error: 529 Overloaded", "API Error: 429 rate_limit_error", "API Error: Connection error.", "Request timed out", "Credit balance is too low",
    "Invalid API key · Please run /login", "You've hit your weekly limit · resets 8am (Europe/London)"];
  for (const reason of lost) assert.equal(isProviderLost(reason), true, reason);
  for (const reason of ["API Error: 400 bad request", "the builder exited 1", "the builder printed no result", "the tests say API Error: 500"]) assert.equal(isProviderLost(reason), false, reason);
});

test("HEY-641: a refused model is told from other failures", () => {
  assert.equal(isModelRefused("There's an issue with the selected model (claude-nope). It may not exist."), true);
  assert.equal(isModelRefused("API Error: 404 not_found_error: model: claude-nope"), true);
  assert.equal(isModelRefused("API Error: 529 Overloaded"), false);
});
