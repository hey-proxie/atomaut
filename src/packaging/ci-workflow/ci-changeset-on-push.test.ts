// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads .github/workflows/ci.yml; no network, no `gh`. a11ign/a11ign#4139: `main` went red on every push because the shared `changeset-required` check has no answer for a push (it reads the pull request number from `github.event.pull_request`, empty on a push, and the API answers 404). A push to `main` has no pull request to decide, so `changeset` does not run there and `gate` accepts its `skipped` on a push and ONLY on a push. `gate`'s own script runs in `ci-changeset-on-push.e2e.test.ts`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const compareCodeUnits = (left: string, right: string): number => (left < right ? -1 : Number(left > right));
const CI_YML = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".github", "workflows", "ci.yml");
const ci = parse(readFileSync(CI_YML, "utf8"));
const EVENTS = ["push", "pull_request", "merge_group"];

/**
 * Whether the `changeset` job runs on `event`. No `if:` is a job that always runs.
 * On a push there is no pull request for the shared changeset check to read (the PR number it reads is empty and the API answers 404), so the job does not run there.
 * @param event the event name the workflow ran for
 */
const changesetRuns = (event: any) => ci.jobs.changeset.if === undefined || conditionHolds(ci.jobs.changeset.if, event);

/**
 * The one condition form `ci.yml` uses on `changeset`; anything else throws, so an unreadable condition is never read as true.
 * @param condition the `if:` text of the job, as `ci.yml` writes it
 * @param event the event name the condition is evaluated for
 */
function conditionHolds(condition: any, event: any) {
  const [, operator, literal] = /^github\.event_name (==|!=) '([a-z_]+)'$/.exec(String(condition).trim()) ?? [];
  if (!operator) throw new Error(`cannot evaluate the condition ${JSON.stringify(condition)}: only \`github.event_name ==|!= '<event>'\` is understood`);
  return operator === "==" ? event === literal : event !== literal;
}

test("a push to main does not evaluate the changeset check: the changeset job's condition is false on push and true on the other two events", () => {
  assert.equal(changesetRuns("push"), false);
  assert.equal(changesetRuns("pull_request"), true);
  assert.equal(changesetRuns("merge_group"), true);
});

test("gate needs the changeset job, so a skip on push is read by gate and not lost", () => {
  assert.deepEqual([...ci.jobs.gate.needs].toSorted(compareCodeUnits), ["changeset", "lint", "release-age", "release-dry-run", "slow-core", "suite", "test-titles", "typecheck", "ui"]);
});

test("ci.yml still triggers on the three events this test covers", () => {
  assert.deepEqual(Object.keys(ci.on).toSorted(compareCodeUnits), [...EVENTS].toSorted(compareCodeUnits));
});
