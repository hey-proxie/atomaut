/** HEY-439: what one run says beside another */
import assert from "node:assert/strict";
import { test } from "node:test";

import { observedOf, verdictOf } from "./verdict.ts";

const ending = (...statuses: string[]) => observedOf({ tests: statuses.map((status) => ({ testPath: "a.test.ts", fullName: status, status })) });

test("HEY-439: a test that fails is not one that was skipped", () => {
  assert.deepEqual([...ending("pass", "fail", "skip").skipped], ["a.test.ts > skip"]);
});

test("HEY-439: with no test passing unbroken a run says nothing, and says whether one was skipped", () => {
  assert.deepEqual(verdictOf(ending("fail"), ending("fail")), { kind: "blind", isFailing: true, already: { names: [], unnamed: 0 } });
  assert.deepEqual(verdictOf(ending("skip"), ending("skip")), { kind: "blind", isFailing: false, already: { names: ["a.test.ts > skip"], unnamed: 0 } });
});

test("HEY-671: a test skipped in both runs is in the verdict when another passed, and a todo one is not", () => {
  const both = ending("pass", "skip", "todo");
  assert.deepEqual(verdictOf(both, both), { kind: "passed", isSkipped: false, already: { names: ["a.test.ts > skip"], unnamed: 0 } });
});

test("HEY-671: a test skipped only with the fault stays apart from those skipped without it", () => {
  assert.deepEqual(verdictOf(ending("pass"), observedOf({ tests: [{ testPath: "a.test.ts", fullName: "pass", status: "skip" }] })), { kind: "passed", isSkipped: true, already: { names: [], unnamed: 0 } });
});

test("HEY-671: a run with the fault in which every test was skipped is not run, and says so", () => {
  assert.deepEqual(verdictOf(ending("pass"), observedOf({ tests: [], isAllSkipped: true })), { kind: "not-run", why: "every test was skipped with it" });
});
