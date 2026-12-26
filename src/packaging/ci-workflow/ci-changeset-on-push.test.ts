// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- reads .github/workflows/ci.yml and runs `gate`'s own script under bash; no network, no `gh` a11ign/a11ign#4139: `main` went red on every push because the shared `changeset-required` check has no answer for a push (it reads the pull request number from `github.event.pull_request`, empty on a push, and the API answers 404). A push to `main` has no pull request to decide, so `changeset` does not run there and `gate` accepts its `skipped` on a push and ONLY on a push.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import type { GateOptions } from "./ci-changeset-on-push.types.ts";

const compareCodeUnits = (left: string, right: string): number => (left < right ? -1 : Number(left > right));
const CI_YML = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".github", "workflows", "ci.yml");
const ci = parse(readFileSync(CI_YML, "utf8"));
const EVENTS = ["push", "pull_request", "merge_group"];
const RESULTS = ["success", "failure", "skipped", "cancelled"];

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

function assertSkippedChangesetRejected(event: string) {
  const reading = gate(event, { ...allSuccess, changeset: "skipped" });
  assert.equal(reading.ok, false, `a skipped changeset on ${event} must fail gate`);
  assert.match(reading.output, /skipped/);
}

/**
 * Run `gate`'s script on `event` with the given results, on a draft pull request when `draft`; `ok` is whether `gate` would be green.
 * @param event the event name the workflow ran for
 * @param results the result of each needed job, by job name
 * @param options the run's flags
 * @param options.draft whether the pull request is a draft
 */
function gate(event: any, results: any, { draft = false }: GateOptions = {}) {
  const step = ci.jobs.gate.steps.find((candidate: any) => candidate.run);
  const values: Record<string, any> = { "github.event_name": event, "github.event.pull_request.draft": event === "pull_request" ? String(draft) : "" };
  for (const [job, result] of Object.entries(results)) values[`needs.${job}.result`] = result;
  const environment = Object.fromEntries(Object.entries(step.env ?? {}).map(([key, value]) => [key, fill((value as any), values)]));
  const ran = spawnSync("bash", ["-eo", "pipefail", "-c", fill(step.run, values)], { env: { PATH: process.env.PATH, ...environment }, encoding: "utf8" });
  return { ok: ran.status === 0, output: ran.stdout + ran.stderr };
}

/**
 * Replaces each `${{ name }}` expression in `text` with its value.
 * @param text the `run:` script or `env:` value that holds the expressions
 * @param values the value of each expression, by its name
 */
function fill(text: string, values: Record<string, string>) {
  return text.replaceAll(/\$\{\{\s*([\w.-]+)\s*\}\}/g, (_, name) => {
    if (!Object.hasOwn(values, name)) throw new Error(`gate uses \${{ ${name} }}, which this test does not fill`);
    return values[name];
  });
}

const allSuccess = { suite: "success", typecheck: "success", lint: "success", ui: "success", changeset: "success", "release-dry-run": "success", "release-age": "success", "test-titles": "success" };

test("a push to main does not evaluate the changeset check: the changeset job's condition is false on push and true on the other two events", () => {
  assert.equal(changesetRuns("push"), false);
  assert.equal(changesetRuns("pull_request"), true);
  assert.equal(changesetRuns("merge_group"), true);
});

test("gate needs the changeset job, so a skip on push is read by gate and not lost", () => {
  assert.deepEqual([...ci.jobs.gate.needs].toSorted(compareCodeUnits), ["changeset", "lint", "release-age", "release-dry-run", "suite", "test-titles", "typecheck", "ui"]);
});

test("gate accepts a skipped changeset on a push, and ONLY on a push", () => {
  assert.equal(gate("push", { ...allSuccess, changeset: "skipped" }).ok, true);
  for (const event of ["pull_request", "merge_group"]) assertSkippedChangesetRejected(event);
});

test("gate is green when every job succeeded, on every event (the accepting twin of the rejections)", () => {
  for (const event of EVENTS) assert.equal(gate(event, allSuccess).ok, true, event);
});

test("gate rejects a failed or cancelled changeset on every event, push included", () => {
  for (const event of EVENTS) {
    for (const result of ["failure", "cancelled"]) assert.equal(gate(event, { ...allSuccess, changeset: result }).ok, false, `${event} / changeset ${result}`);
  }
});

const JOBS = ["suite", "typecheck", "lint", "ui", "release-dry-run", "release-age", "test-titles"];
const FAILURES = RESULTS.filter((candidate) => candidate !== "success");

test("gate rejects a skipped, failed or cancelled suite, typecheck, lint, ui, release dry run and release-age hold on every event, push included", () => {
  const cases = EVENTS.flatMap((event) => JOBS.flatMap((job) => FAILURES.map((result) => ({ event, job, result }))));
  for (const { event, job, result } of cases) assert.equal(gate(event, { ...allSuccess, [job]: result }).ok, false, `${event} / ${job} ${result}`);
});

test("on a push, a failed suite still fails gate beside a skipped changeset (the skip excuses nothing else)", () => {
  assert.equal(gate("push", { ...allSuccess, suite: "failure", changeset: "skipped" }).ok, false);
  assert.equal(gate("push", { ...allSuccess, typecheck: "failure", changeset: "skipped" }).ok, false);
  assert.equal(gate("push", { ...allSuccess, lint: "failure", changeset: "skipped" }).ok, false);
  assert.equal(gate("push", { ...allSuccess, ui: "failure", changeset: "skipped" }).ok, false);
});

test("ci.yml still triggers on the three events this test covers", () => {
  assert.deepEqual(Object.keys(ci.on).toSorted(compareCodeUnits), [...EVENTS].toSorted(compareCodeUnits));
});

test("gate accepts a skipped ui job on a draft pull request, and nowhere else", () => {
  const uiSkipped = { ...allSuccess, ui: "skipped" };
  assert.equal(gate("pull_request", uiSkipped, { draft: true }).ok, true);
  assert.equal(gate("pull_request", uiSkipped).ok, false);
  for (const event of ["merge_group", "push"]) assert.equal(gate(event, uiSkipped).ok, false, event);
  assert.equal(gate("pull_request", { ...allSuccess, ui: "failure" }, { draft: true }).ok, false);
});
