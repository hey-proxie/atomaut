/** HEY-203: the `release-age` job runs the check against both lockfiles on every event, judged against the first parent, and `gate` needs it and reads its result. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { parse } from "yaml";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import type { Job, JobEdit, ReleaseAgeCheck, RunEdit, Step, Workflow } from "./ci-job.types.ts";

const load = (): Workflow => parse(readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8")) as Workflow;
const scriptOf = (job: Job | undefined): string => (job?.steps ?? []).map((step) => step.run ?? "").join("\n");
const cliStep = (ci: Workflow): Step | undefined => ci.jobs["release-age"]?.steps?.find((step) => step.run?.includes("release-age-cli.ts"));

/** Each check of the `release-age` job and `gate`: what is wrong in `ci`, or `null`. */
const CHECKS: readonly ReleaseAgeCheck[] = [
  (ci) => (ci.jobs["release-age"] === undefined ? "there is no `release-age` job" : null),
  (ci) => (ci.jobs["release-age"]?.if === undefined ? null : "the job has an `if:`, so a skipped run would be read by gate"),
  (ci) => (Object.keys(ci.on).toSorted(compareCodeUnits).join(',') === "merge_group,pull_request,push" ? null : "ci.yml no longer runs on pull_request, merge_group and push"),
  (ci) => (ci.jobs["release-age"]?.steps?.find((step) => step.uses?.startsWith("actions/checkout"))?.with?.["fetch-depth"] === 2 ? null : "the checkout is not two commits deep, so HEAD^1 may be missing"),
  (ci) => (scriptOf(ci.jobs["release-age"]).includes("git diff --name-only HEAD^1 HEAD") ? null : "the job does not judge the change against HEAD^1"),
  (ci) => (/--base HEAD\^1 --head HEAD\b/.test(cliStep(ci)?.run ?? "") ? null : "the CLI is not run from HEAD^1 to HEAD"),
  (ci) => (cliStep(ci)?.run?.includes("--lockfile pnpm-lock.yaml") ? null : "the CLI is not given --lockfile pnpm-lock.yaml"),
  (ci) => (cliStep(ci)?.run?.includes("--lockfile ui/pnpm-lock.yaml") ? null : "the CLI is not given --lockfile ui/pnpm-lock.yaml"),
  (ci) => (cliStep(ci)?.if?.includes("touched") ? null : "the CLI step is not conditional on the lockfile having changed"),
  (ci) => (/^pnpm install --frozen-lockfile --ignore-scripts$[\s\S]*release-age-cli\.ts/m.test(cliStep(ci)?.run ?? "") ? null : "the CLI is not run after a frozen lockfile install with no scripts"),
  (ci) => (/^git checkout HEAD\^1 -- package\.json pnpm-lock\.yaml pnpm-workspace\.yaml vendor$[\s\S]*^pnpm install /m.test(cliStep(ci)?.run ?? "") ? null : "what is installed is not the base's lockfile"),
  (ci) => (Array.isArray(ci.jobs.gate?.needs) && ci.jobs.gate.needs.includes("release-age") ? null : "gate does not need the `release-age` job"),
  (ci) => (scriptOf(ci.jobs.gate).includes("${{ needs.release-age.result }}") ? null : "gate's script does not read the release-age job's result"),
];

/**
 * The problems of a broken copy of the workflow, one line each.
 * @param broken the copy of the workflow, with something broken in it
 */
const seen = (broken: Workflow): string => problems(broken).join("\n");

/**
 * What is wrong with the `release-age` job and `gate` in `ci`.
 * @param ci the parsed workflow
 * @returns the problems, one line each
 */
function problems(ci: Workflow): string[] {
  return CHECKS.map((check) => check(ci)).filter((problem): problem is string => problem !== null);
}

/** `ci` with the job `name` replaced by `edit` of it, or removed when `edit` gives none. */
function editJob(ci: Workflow, name: string, edit: JobEdit): Workflow {
  const jobs = Object.entries(ci.jobs).flatMap(([each, job]) => (each === name ? (edit(job) === undefined ? [] : [[each, edit(job)]]) : [[each, job]]));
  return { ...ci, jobs: Object.fromEntries(jobs) as Workflow["jobs"] };
}

/** `job` with `edit` applied to each step's `run` text. */
const editRuns = (job: Job, edit: RunEdit): Job => ({ ...job, steps: job.steps?.map((step) => (step.run === undefined ? step : { ...step, run: edit(step.run) })) });

test("the real ci.yml passes every release-age check", () => {
  assert.deepEqual(problems(load()), []);
});

test("each check sees the thing it checks broken, on a copy", () => {
  const ci = load();
  assert.match(seen(editJob(ci, "release-age", () => undefined)), /no `release-age` job/);
  assert.match(seen(editJob(ci, "release-age", (job) => ({ ...job, if: "github.event_name == 'push'" }))), /has an `if:`/);
  assert.match(seen(editJob(ci, "release-age", (job) => ({ ...job, steps: job.steps?.map((step) => (step.uses?.startsWith("actions/checkout") ? { ...step, with: { "fetch-depth": 1 } } : step)) }))), /two commits deep/);
  assert.match(seen(editJob(ci, "release-age", (job) => editRuns(job, (run) => run.replaceAll("HEAD^1", "HEAD~5")))), /HEAD\^1/);
  assert.match(seen(editJob(ci, "release-age", (job) => editRuns(job, (run) => run.replace(" --lockfile ui/pnpm-lock.yaml", "")))), /ui\/pnpm-lock\.yaml/);
  assert.match(seen(editJob(ci, "release-age", (job) => editRuns(job, (run) => run.replace("pnpm install --frozen-lockfile --ignore-scripts\n", "")))), /frozen lockfile install/);
  assert.match(seen(editJob(ci, "release-age", (job) => editRuns(job, (run) => run.replace(" --ignore-scripts", "")))), /frozen lockfile install/);
  assert.match(seen(editJob(ci, "release-age", (job) => editRuns(job, (run) => run.replace("git checkout HEAD^1 --", "git status --")))), /not the base's lockfile/);
  assert.match(seen(editJob(ci, "gate", (job) => ({ ...job, needs: (job.needs as string[]).filter((need) => need !== "release-age") }))), /gate does not need/);
  assert.match(seen(editJob(ci, "gate", (job) => editRuns(job, (run) => run.replace("${{ needs.release-age.result }}", "success")))), /does not read/);
});
