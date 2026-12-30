/** Tests of `tree-facts.ts`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { heldRefsSummary } from "./tree-facts.ts";

test("#1054: every OPEN pull request is named, the rest are counted -- and the count is stated, not cut", () => {
  const summary = heldRefsSummary([
    { ref: "origin/a", state: "PR #1052 OPEN" },
    { ref: "origin/b", state: "no PR" },
    { ref: "origin/c", state: "PR #181 CLOSED" },
    { ref: "origin/d", state: "PR #172 CLOSED" },
  ]);
  assert.match(summary.join(" "), /origin\/a \(PR #1052 OPEN\)/, "the one B4 acts on is named");
  assert.ok(!/origin\/c/.test(summary.join(" ")), "a closed PR is a number, not a line");
  assert.match(summary.join(" "), /3 branch\(es\) \(1 with no PR, 2 whose PR is CLOSED\)/,
    "the count and the states are stated -- a list cut to fit reads as a complete list");
  assert.deepEqual(heldRefsSummary([{ ref: "origin/z", state: "no PR" }]),
    ["1 branch(es) (1 with no PR) -- a merge cost, nobody to wait for"],
    "and with no OPEN holder there is no dangling 'and N more' after a list that was never printed");
});
