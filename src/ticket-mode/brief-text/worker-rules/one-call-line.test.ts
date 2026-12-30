import assert from "node:assert/strict";
import { test } from "node:test";

import { briefWith } from "../../worker-files/brief-fixture.ts";
import { ONE_CALL_LINE } from "./one-call-line.ts";

test("HEY-471: the work brief says in one line not to put a long heredoc and a command substitution in one call", () => {
  assert.ok(!ONE_CALL_LINE.includes("\n"));
  assert.ok(ONE_CALL_LINE.includes("do not put a long heredoc and a command with `$( ... )` in one call"));
  assert.ok(briefWith().includes(`\n\n${ONE_CALL_LINE}\n\n`));
});
