/** HEY-439: what one run says beside another */
import assert from "node:assert/strict";
import { test } from "node:test";

import { observedOf, verdictOf } from "./verdict.ts";

const ending = (...statuses: string[]) => observedOf({ tests: statuses.map((status) => ({ testPath: "a.test.ts", fullName: status, status })) });

test("HEY-439: a test that fails is not one that was skipped", () => {
  assert.deepEqual([...ending("pass", "fail", "skip").skipped], ["a.test.ts > skip"]);
});

test("HEY-439: with no test passing unbroken a run says nothing, and says whether one was skipped", () => {
  assert.deepEqual(verdictOf(ending("fail"), ending("fail")), { kind: "blind", isSkipped: false });
  assert.deepEqual(verdictOf(ending("skip"), ending("skip")), { kind: "blind", isSkipped: true });
});
