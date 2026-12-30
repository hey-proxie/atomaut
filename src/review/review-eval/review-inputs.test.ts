import assert from "node:assert/strict";
import { test } from "node:test";

import { closedRowOf } from "./review-inputs.ts";

test("closedRowOf: the full form names its own repository, the bare form is the pull request's, and no closing line is null", () => {
  assert.deepEqual(closedRowOf("Closes a11ign/agent-org#1240\n", "a11ign/agent-org"), { repo: "a11ign/agent-org", number: 1240 });
  assert.deepEqual(closedRowOf("Closes a11ign/a11ign#5125", "a11ign/agent-org"), { repo: "a11ign/a11ign", number: 5125 }, "a row of another repository is read there");
  assert.deepEqual(closedRowOf("text\n\nCloses #5278\n", "a11ign/a11ign"), { repo: "a11ign/a11ign", number: 5278 });
  assert.equal(closedRowOf("Closes: none", "a11ign/agent-org"), null);
  assert.equal(closedRowOf("no closing line, just #12", "a11ign/agent-org"), null);
});
