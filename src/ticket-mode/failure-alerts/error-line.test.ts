/** HEY-289: a failure line ends with its stable code, then its ticket and run, on one line */
import assert from "node:assert/strict";
import { test } from "node:test";

import { errorLine } from "./error-line.ts";

test("a line ends with its code, ticket and run", () => {
  assert.equal(errorLine("the comment was refused", { code: "tracker-comment-failed", ticket: "HEY-7", run: "w1" }), "the comment was refused error=tracker-comment-failed ticket=HEY-7 run=w1");
});

test("a line with no ticket and no run ends with its code", () => {
  assert.equal(errorLine("the tracker is away", { code: "tracker-write-failed" }), "the tracker is away error=tracker-write-failed");
});

test("a message of several lines stays one line, so the code is on the line that says what failed", () => {
  assert.equal(errorLine("failed: a\n  b\nc", { code: "run-crashed" }), "failed: a b c error=run-crashed");
});
