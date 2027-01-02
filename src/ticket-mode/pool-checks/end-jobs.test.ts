/** HEY-680: the job that ended a run is red beside the job it ended it for, and the board answers the failure once, as that job's. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { isEndJobAmong } from "../../ci/newest-check-run.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import { checksToAnswer } from "./held-pull-update.ts";

const answeredFor = (names: readonly string[], failing: readonly string[] = names): string[] =>
  checksToAnswer({ failing, failures: names.map((name) => ({ name, detailsUrl: null })) } as unknown as PullFeedback).map(({ name }) => name);

test("HEY-680: the end job of a failed job is not answered, whether the red one the host requires is gate or each of them", () => {
  assert.deepEqual(answeredFor(["lint", "end-lint", "gate"], ["gate"]), ["lint"]);
  assert.deepEqual(answeredFor(["lint", "end-lint"]), ["lint"]);
  assert.deepEqual(answeredFor(["suite (2)", "end-suite", "changeset / changeset-required", "end-changeset", "gate"], ["gate"]), ["suite (2)", "changeset / changeset-required"]);
});

test("HEY-680: an end job that is red alone, as for a job cut at its time limit, is answered, and so is a check merely named like one", () => {
  assert.deepEqual(answeredFor(["end-lint", "gate"], ["gate"]), ["end-lint"]);
  assert.deepEqual(answeredFor(["end-to-end", "lint", "gate"], ["gate"]), ["end-to-end", "lint"]);
  assert.equal(isEndJobAmong("end-lint", ["end-lint", "lint-types"]), false, "another job whose name only begins the same");
});
