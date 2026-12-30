/** Tests of `pre-write-checks.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { ROW, TEST_PATH } from "../../../packaging/row-specification/tests-first.test.support.ts";
import { forgetActivation } from "../../../plugins/active.ts";
import { testsFirstClaimReason } from "../../../row-claim-program.ts";

afterEach(() => forgetActivation());

test("DONE-WHEN 1a: a claim of a marked row that names no test path is refused, and the reason says what to write", () => {
  const reason = testsFirstClaimReason("## Region\nsrc/a.ts\nTests-first: TBD", ROW, { enabled: true });
  assert.ok(reason, "a marked row naming no test file is refused at claim");
  assert.match(reason as string, new RegExp(`#${ROW}`));
  assert.match(reason as string, /Tests-first/);
  assert.match(reason as string, /test file/, "it says what the line must carry");
});

test("DONE-WHEN 1a POSITIVE CONTROLS: the same row is claimed when it names a test, when it is unmarked, and when the flag is off", () => {
  assert.equal(testsFirstClaimReason(`Tests-first: ${TEST_PATH}`, ROW, { enabled: true }), null, "a named test file is the whole requirement");
  assert.equal(testsFirstClaimReason("## Region\nsrc/a.ts", ROW, { enabled: true }), null, "an unmarked row is exempt: decomposition, investigation, fleet");
  assert.equal(testsFirstClaimReason("Tests-first: TBD", ROW, { enabled: false }), null, "flag off is today's behaviour");
});
