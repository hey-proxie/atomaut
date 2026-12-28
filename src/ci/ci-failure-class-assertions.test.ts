/**
 * The fake code host and a fake decision state only: no network, no real key, no corpus.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { forgetActivation } from "../plugins/active.ts";
import { isRateLimitOrLostRunner } from "./ci-log-lines.ts";

afterEach(() => forgetActivation());
const ON = { assertionsOnly: true };

test("a rate limit that a failing assertion itself names is still the cause, with the flag ON", () => {
  assert.equal(isRateLimitOrLostRunner("AssertionError: expected the rate limit to reset\n", ON), true);
  assert.equal(isRateLimitOrLostRunner("not ok 1 - the thing\nAssertionError: expected 1 to equal 2\n", ON), false);
});
