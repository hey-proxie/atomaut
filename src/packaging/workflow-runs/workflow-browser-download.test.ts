/**
 * A slow download server costs a job two minutes, not twelve (HEY-432): on 2026-12-26 a `ui` job waited 11 minutes for Ubuntu's package server, which `--with-deps` asks for packages
 * the runner's image and the page checks do not need. No workflow asks for them, and each browser download has a minute and one more try.
 *
 * THE CHECK IS A FUNCTION OVER THE PARSED FILES, returning what is wrong, and is also run on copies with one thing broken, as `ci-ui-job.test.ts` does.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { parse } from "yaml";

import type { Breaking, Step, Workflows } from "./workflow-browser-download.types.ts";

const DIR = new URL("../../../.github/workflows/", import.meta.url);
const SYSTEM_PACKAGES = /--with-deps|\binstall-deps\b/;
const INSTALLS_BROWSER = /\bplaywright(?:-core)?\s+install\b/;
const DOWNLOAD_SERVER = "cdn.playwright.dev";

const real: Workflows = Object.fromEntries(readdirSync(DIR).filter((file) => /\.ya?ml$/.test(file))
  .map((file) => [file, parse(readFileSync(new URL(file, DIR), "utf8"))]));

const isInstall = ({ run = "" }: Step): boolean => INSTALLS_BROWSER.test(run);

/** The problems of the real workflows after `breakIt` changed a copy of the `ui` job's steps. */
function problemsAfter(breakIt: Breaking): string {
  const copy = structuredClone(real);
  const steps = copy["ci.yml"].jobs.ui.steps ?? [];
  breakIt(steps, steps.findIndex(isInstall));
  return problemsOf(copy).join("\n");
}

function problemsOf(workflows: Workflows): string[] {
  return [...packageProblems(workflows), ...downloadingJobs(workflows).flatMap(([name, steps]) => tryProblems(name, steps))];
}

function packageProblems(workflows: Workflows): string[] {
  return Object.entries(workflows).flatMap(([file, { jobs }]) => Object.values(jobs)
    .flatMap(({ steps = [] }) => steps)
    .filter(({ run = "" }) => SYSTEM_PACKAGES.test(run))
    .map(({ run }) => `${file} asks the package server: ${run}`));
}

/** Each job of `workflows` that downloads a browser, as `<file>: <job>` and its steps. */
function downloadingJobs(workflows: Workflows): [string, Step[]][] {
  return Object.entries(workflows).flatMap(([file, { jobs }]) => Object.entries(jobs)
    .flatMap(([job, { steps = [] }]): [string, Step[]][] => (steps.some(isInstall) ? [[`${file}: ${job}`, steps]] : [])));
}

/** What is wrong, in the `steps` of the job `name`, with the two tries and with the step that says why both failed. */
function tryProblems(name: string, steps: Step[]): string[] {
  const at = steps.findIndex(isInstall);
  const [first, second, reason] = steps.slice(at, at + 3);
  if (!second || !isInstall(second) || steps.filter(isInstall).length !== 2) return [`${name}: the download is not tried exactly twice, one try right after the other`];
  return [...limitProblems(name, [first, second]), ...orderProblems(name, first, second), ...reasonProblems(name, second, reason)];
}

function limitProblems(name: string, tries: Step[]): string[] {
  return tries.every((step) => step["timeout-minutes"] === 1) ? [] : [`${name}: a try is not limited to 1 minute`];
}

function orderProblems(name: string, first: Step, second: Step): string[] {
  const isFirstTolerated = first["continue-on-error"] === true && second["continue-on-error"] === undefined;
  return [
    ...(first.run === second.run ? [] : [`${name}: the second try runs another command`]),
    ...(isFirstTolerated ? [] : [`${name}: the first try alone must be allowed to fail`]),
    ...(first.id && second.if === `steps.${first.id}.outcome == 'failure'` ? [] : [`${name}: the second try does not run on the first one's failure`]),
  ];
}

function reasonProblems(name: string, second: Step, reason: Step | undefined): string[] {
  const isAfterBoth = second.id !== undefined && reason?.if === `failure() && steps.${second.id}.outcome == 'failure'`;
  const isServerNamed = reason?.run?.includes("::error::") && reason.run.includes(DOWNLOAD_SERVER);
  return isAfterBoth && isServerNamed ? [] : [`${name}: no step after the second try says that ${DOWNLOAD_SERVER} failed`];
}

test("no workflow asks the package server, and every browser download has two tries of a minute and names its server", () => {
  const found = new Set(downloadingJobs(real).map(([name]) => name));
  for (const job of ["ci.yml: ui", "ui-publish-repeat.yml: repeat"]) assert.ok(found.has(job), `${job} was not found, so it was not checked`);
  assert.deepEqual(problemsOf(real), []);
});

test("a command that asks for system packages is seen", () => {
  for (const command of ["playwright-core install --with-deps chromium", "playwright-core install-deps chromium"]) {
    assert.match(problemsAfter((steps) => { steps.push({ run: command }); }), /asks the package server/, command);
  }
});

test("a try with no limit or a longer one is seen", () => {
  for (const offset of [0, 1]) {
    assert.match(problemsAfter((steps, at) => Object.assign(steps[at + offset], { "timeout-minutes": undefined })), /not limited to 1 minute/);
    assert.match(problemsAfter((steps, at) => Object.assign(steps[at + offset], { "timeout-minutes": 12 })), /not limited to 1 minute/);
  }
});

test("a missing, different or unconditional second try is seen, and a failure that is hidden or fatal too early", () => {
  assert.match(problemsAfter((steps, at) => steps.splice(at + 1, 1)), /not tried exactly twice/);
  assert.match(problemsAfter((steps, at) => Object.assign(steps[at + 1], { run: `${steps[at + 1].run} firefox` })), /another command/);
  assert.match(problemsAfter((steps, at) => Object.assign(steps[at + 1], { if: undefined })), /does not run on the first one's failure/);
  assert.match(problemsAfter((steps, at) => Object.assign(steps[at], { "continue-on-error": undefined })), /allowed to fail/);
  assert.match(problemsAfter((steps, at) => Object.assign(steps[at + 1], { "continue-on-error": true })), /allowed to fail/);
});

test("a failure that does not say which server it was is seen", () => {
  assert.match(problemsAfter((steps, at) => steps.splice(at + 2, 1)), /says that/);
  assert.match(problemsAfter((steps, at) => Object.assign(steps[at + 2], { if: "steps.chromium-again.outcome == 'failure'" })), /says that/);
  assert.match(problemsAfter((steps, at) => Object.assign(steps[at + 2], { run: "echo '::error::Chromium failed'" })), /says that/);
});
