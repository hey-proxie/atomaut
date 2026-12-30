/** The text of the wake cache report. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFINITIONS } from "./render.ts";

test("DEFINITIONS states the cold rule in #4055's words", () => {
  const rule = DEFINITIONS.find((line) => line.startsWith("COLD-WAKE RATE"));
  assert.ok(rule, "no COLD-WAKE RATE definition");
  assert.ok(rule.includes("the share of first requests after an order whose `cache_creation_input_tokens` exceed half the context"));
  assert.ok(DEFINITIONS.some((line) => line.startsWith("CACHE WRITES BY TTL")));
});
