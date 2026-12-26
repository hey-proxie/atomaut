// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- reads .github/workflows/ci.yml and runs `gate`'s own script under bash, one start over each test's table of results; no network, no `gh` a11ign/a11ign#4139: `main` went red on every push because the shared `changeset-required` check has no answer for a push (it reads the pull request number from `github.event.pull_request`, empty on a push, and the API answers 404). A push to `main` has no pull request to decide, so `changeset` does not run there and `gate` accepts its `skipped` on a push and ONLY on a push.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import type { GateReading, GateRequest, NamedGateRequest } from "./ci-changeset-on-push.types.ts";

const CI_YML = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".github", "workflows", "ci.yml");
const ci = parse(readFileSync(CI_YML, "utf8"));
const EVENTS = ["push", "pull_request", "merge_group"];
const RESULTS = ["success", "failure", "skipped", "cancelled"];

const step = ci.jobs.gate.steps.find((candidate: any) => candidate.run);
const quoted = (text: string): string => `'${text.replaceAll("'", () => String.raw`'\''`)}'`;

/**
 * Every one of `requests` turns `gate` red.
 * @param requests the runs, each with the name a failure is told by
 */
function assertAllRejected(requests: NamedGateRequest[]): void {
  for (const [at, reading] of gates(requests).entries()) assert.equal(reading.ok, false, requests[at]!.name);
}

/**
 * Run `gate`'s script once for each request, all in one `bash`; `ok` is whether `gate` would be green.
 * @param requests the runs, answered in this order
 */
function gates(requests: GateRequest[]): GateReading[] {
  const ran = spawnSync("bash", ["-c", requests.map(subshellOf).join("")], { env: { PATH: process.env.PATH }, encoding: "utf8" });
  const said = ran.stdout.split("\0").slice(0, -1);
  assert.equal(said.length, requests.length, `every run reported: ${ran.stderr}`);
  return said.map((text) => ({ ok: text.slice(text.lastIndexOf("\n") + 1) === "0", output: text.slice(0, text.lastIndexOf("\n")) }));
}

/**
 * One run of `gate`'s script as a subshell of the batch, with the step's own shell flags and environment, then its output and its exit status, ended by a NUL.
 * @param request the run
 * @param request.event the event name the workflow ran for
 * @param request.results the result of each needed job, by job name
 * @param request.draft whether the pull request is a draft
 */
function subshellOf({ event, results, draft = false }: GateRequest): string {
  const values: Record<string, any> = { "github.event_name": event, "github.event.pull_request.draft": event === "pull_request" ? String(draft) : "" };
  for (const [job, result] of Object.entries(results)) values[`needs.${job}.result`] = result;
  const exports = Object.entries(step.env ?? {}).map(([key, value]) => `export ${key}=${quoted(fill(value as any, values))}\n`).join("");
  return `(\nset -eo pipefail\n${exports}${fill(step.run, values)}\n) 2>&1\nprintf '\\n%s\\0' "$?"\n`;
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

const allSuccess = { suite: "success", typecheck: "success", lint: "success", ui: "success", changeset: "success", "release-dry-run": "success", "release-age": "success", "test-titles": "success", "slow-core": "success" };

test("gate accepts a skipped changeset on a push, and ONLY on a push", () => {
  const others = ["pull_request", "merge_group"];
  const [push, ...rejected] = gates(["push", ...others].map((event) => ({ event, results: { ...allSuccess, changeset: "skipped" } })));
  assert.equal(push.ok, true);
  for (const [at, reading] of rejected.entries()) {
    assert.equal(reading.ok, false, `a skipped changeset on ${others[at]} must fail gate`);
    assert.match(reading.output, /skipped/);
  }
});

test("gate is green when every job succeeded, on every event (the accepting twin of the rejections)", () => {
  const readings = gates(EVENTS.map((event) => ({ event, results: allSuccess })));
  for (const [at, reading] of readings.entries()) assert.equal(reading.ok, true, EVENTS[at]);
});

test("gate rejects a failed or cancelled changeset on every event, push included", () => {
  assertAllRejected(EVENTS.flatMap((event) => ["failure", "cancelled"].map((result) => ({ event, results: { ...allSuccess, changeset: result }, name: `${event} / changeset ${result}` }))));
});

const JOBS = ["suite", "typecheck", "lint", "ui", "release-dry-run", "release-age", "test-titles", "slow-core"];
const FAILURES = RESULTS.filter((candidate) => candidate !== "success");

test("gate rejects a skipped, failed or cancelled suite, typecheck, lint, ui, release dry run and release-age hold on every event, push included", () => {
  const cases = EVENTS.flatMap((event) => JOBS.flatMap((job) => FAILURES.map((result) => ({ event, job, result }))));
  assertAllRejected(cases.map(({ event, job, result }) => ({ event, results: { ...allSuccess, [job]: result }, name: `${event} / ${job} ${result}` })));
});

test("on a push, a failed suite still fails gate beside a skipped changeset (the skip excuses nothing else)", () => {
  assertAllRejected(["suite", "typecheck", "lint", "ui"].map((job) => ({ event: "push", results: { ...allSuccess, [job]: "failure", changeset: "skipped" }, name: job })));
});

test("gate accepts a skipped ui job on a draft pull request, and nowhere else", () => {
  const uiSkipped = { ...allSuccess, ui: "skipped" };
  const [draft, ready, mergeGroup, push, draftFailure] = gates([{ event: "pull_request", results: uiSkipped, draft: true }, { event: "pull_request", results: uiSkipped },
    { event: "merge_group", results: uiSkipped }, { event: "push", results: uiSkipped }, { event: "pull_request", results: { ...allSuccess, ui: "failure" }, draft: true }]);
  assert.equal(draft.ok, true);
  assert.equal(ready.ok, false);
  assert.equal(mergeGroup.ok, false, "merge_group");
  assert.equal(push.ok, false, "push");
  assert.equal(draftFailure.ok, false);
});
