import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { HOUR, MINUTE } from "../replies/reply-fixture.ts";
import { describeAge, PLACEHOLDER_NAMES } from "./vocabulary.ts";

describe("done-when 1: a placeholder renders what its reader returns, and the message ends with the as-of stamp", () => {
  test("an age is the two most significant units", () => {
    assert.equal(describeAge(0), "0m");
    assert.equal(describeAge(59 * MINUTE + 59_000), "59m");
    assert.equal(describeAge(HOUR), "1h 0m");
    assert.equal(describeAge(26 * HOUR + 30 * MINUTE), "1d 2h");
    assert.throws(() => describeAge(-1), /not an age/);
  });
});

describe("(5) the list of placeholder names is pinned, because the liaison's brief restates it", () => {
  test("PLACEHOLDER_NAMES is exactly this list: a name added or dropped is a name the brief must learn or forget", () => {
    assert.deepEqual([...PLACEHOLDER_NAMES], [
      "issue:<number>.number", "issue:<number>.state", "issue:<number>.labels",
      "pr:<number>.number", "pr:<number>.state", "pr:<number>.review",
      "run:<id>.status", "run:<id>.conclusion",
      "ready.count",
      "open.count",
      "last-merge.age",
      "unit:<unit>.state",
      "comment:<id>.quote",
      "fleet.workers-up", "fleet.workers-down",
      "gate.last-tick.age",
      "release:<repo>.latest",
    ]);
  });
});
