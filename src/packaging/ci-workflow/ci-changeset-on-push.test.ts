import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

import { needsOf } from "../../lib/workflow-file.test.support.ts";
import type { WorkflowFile } from "../../lib/workflow-file.types.ts";

const compareCodeUnits = (left: string, right: string): number => (left < right ? -1 : Number(left > right));
const CI_YML = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".github", "workflows", "ci.yml");
const ci: WorkflowFile = parse(readFileSync(CI_YML, "utf8"));
const EVENTS = ["push", "pull_request", "merge_group"];

/**
 * Whether the `changeset` job runs on `event`. No `if:` is a job that always runs.
 * On a push there is no pull request for the shared changeset check to read (the PR number it reads is empty and the API answers 404), so the job does not run there.
 * @param event the event name the workflow ran for
 */
const changesetRuns = (event: string) => ci.jobs.changeset.if === undefined || conditionHolds(ci.jobs.changeset.if, event);

/**
 * The one condition form `ci.yml` uses on `changeset`; anything else throws, so an unreadable condition is never read as true.
 * @param condition the `if:` text of the job, as `ci.yml` writes it
 * @param event the event name the condition is evaluated for
 */
function conditionHolds(condition: string, event: string) {
  const [, operator, literal] = /^github\.event_name (==|!=) '([a-z_]+)'$/.exec(condition.trim()) ?? [];
  if (!operator) throw new Error(`cannot evaluate the condition ${JSON.stringify(condition)}: only \`github.event_name ==|!= '<event>'\` is understood`);
  return operator === "==" ? event === literal : event !== literal;
}

test("a push to main does not evaluate the changeset check: the changeset job's condition is false on push and true on the other two events", () => {
  assert.equal(changesetRuns("push"), false);
  assert.equal(changesetRuns("pull_request"), true);
  assert.equal(changesetRuns("merge_group"), true);
});

test("gate needs the changeset job, so a skip on push is read by gate and not lost", () => {
  assert.deepEqual([...needsOf(ci.jobs.gate)].filter((id) => !id.startsWith("end-")).toSorted(compareCodeUnits), ["changeset", "host-tests", "lint", "lint-types", "release-age", "release-dry-run", "slow-core", "suite", "test-titles", "typecheck", "ui"]);
});

test("ci.yml still triggers on the three events this test covers", () => {
  assert.deepEqual(Object.keys(ci.on).toSorted(compareCodeUnits), [...EVENTS].toSorted(compareCodeUnits));
});
