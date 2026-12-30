/** Tests of `claimed-row-line.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { forgetActivation } from "../../../plugins/active.ts";
import { filedByLine } from "../../../row-claim-program.ts";
import { appendFiledBy } from "../../../row-file/issue-body-and-region-checks/filing-arguments.ts";

afterEach(() => forgetActivation());

test("#771 ACCEPTANCE: filedByLine reads the exact line appendFiledBy writes", () => {
  const augmented = appendFiledBy("## Region\nfoo", "worker-contracts");
  assert.equal(filedByLine(augmented), "worker-contracts");
});

test("filedByLine is null on a body with no Filed-by line at all", () => {
  assert.equal(filedByLine("## Region\nfoo\n"), null);
});
