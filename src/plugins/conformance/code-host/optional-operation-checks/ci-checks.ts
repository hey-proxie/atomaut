/** The checks of CI: a workflow run and what it left, releases, a check's progress and a branch's runs. */

import { present } from "../../../../lib/present.ts";
import type { Subject } from "../../rows-support.types.ts";
import { expect, isObject, isString } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";
import { withFeature, withFeatureGiven } from "../probe-guards.ts";
import { MISSING_REPOSITORY } from "./refusals.ts";

/** The statuses a workflow run may be in (contract 1.17), and a run id no host holds. */
const CI_STATUSES: ReadonlySet<unknown> = new Set(["queued", "in_progress", "completed"]);

const MISSING_RUN_ID = 2_000_000_000;

/** An address that names no job and no run. */
const NO_JOB = "https://example.invalid/checks/not-a-job";

/** An owner no host holds (contract 5.19). */
const MISSING_ORGANISATION = "no-such-organisation-hey-690";

/** A commit no repository holds (contract 5.11). */
const MISSING_COMMIT = "0".repeat(40);

/** A workflow file no repository holds (contract 4.16). */
const MISSING_WORKFLOW = "no-such-workflow-hey-303.yml";

const isTime = (value: unknown): boolean => value === null || (isString(value) && !Number.isNaN(Date.parse(value)));

const isRunRead = (run: unknown): boolean => isObject(run) && Number.isSafeInteger(run.id) && isString(run.headSha) && isString(run.createdAt) && CI_STATUSES.has(run.status) && Array.isArray(run.jobs);

const isJobRead = (job: unknown): boolean => isObject(job) && Array.isArray(job.labels) && job.labels.every(isString) && isTime(job.startedAt) && isTime(job.completedAt);

export const CI_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "readCiRun answers null for a run it cannot read": withFeature("readCiRun", "the code host has no readCiRun, which is optional (contract 1.17)",
    async ({ host, probe }) => expect(await host.readCiRun(probe.repository, MISSING_RUN_ID) === null, "readCiRun must answer null for a run it cannot read: null is never 'it has not finished'")),
  "readCiRun reads a workflow run's status, conclusion, address, name and jobs": withFeatureGiven({ feature: "readCiRun", detail: "ciRun" }, "the code host has no readCiRun (optional, contract 1.17) or the probe names no workflow run", async ({ host, given }) => {
    const { repository, runId } = given;
    const run = await host.readCiRun(repository, runId);
    expect(isObject(run) && CI_STATUSES.has(run.status) && isString(run.url) && isString(run.name), `readCiRun(${repository}, ${runId}) must read { status: queued | in_progress | completed, conclusion, url, name, jobs }`);
    const hasConclusion = isString(run.conclusion) && run.conclusion !== "";
    const isCompleted = run.status === "completed";
    expect(isCompleted === hasConclusion, "a run has a conclusion once it has completed, and has none before");
    expect(run.jobs === null || (isObject(run.jobs) && Number.isSafeInteger(run.jobs.done) && Number.isSafeInteger(run.jobs.total) && run.jobs.done >= 0 && run.jobs.done <= run.jobs.total && run.jobs.total >= 1), "jobs must be null (none listed) or { done, total } with done no more than total, and at least one job");
  }),
  "readRunArtifacts answers null for a run it cannot read": withFeature("readRunArtifacts", "the code host has no readRunArtifacts, which is optional (contract 4.14)",
    async ({ host, probe }) => expect(await host.readRunArtifacts(probe.repository, MISSING_RUN_ID, "build") === null, "readRunArtifacts must answer null for a run it cannot read: null is never 'it has no such artifact'")),
  "readWorkflowStanding answers null for a repository it cannot read, and none for a workflow it has none of": withFeature("readWorkflowStanding", "the code host has no readWorkflowStanding, which is optional (contract 4.16)", async ({ host, probe }) => {
    expect(await host.readWorkflowStanding(MISSING_REPOSITORY, "release.yml") === null, "readWorkflowStanding must answer null for a repository it cannot read: null is never 'it has no such workflow'");
    const standing = await host.readWorkflowStanding(probe.repository, MISSING_WORKFLOW);
    expect(standing?.kind === "none", "readWorkflowStanding must answer { kind: \"none\" } for a workflow the repository has none of");
  }),
  "readReleasesHolding answers null for a repository it cannot read, and says only of the commits asked what it holds": withFeature("readReleasesHolding", "the code host has no readReleasesHolding, which is optional (contract 5.11)", async ({ host, probe }) => {
    expect(await host.readReleasesHolding(MISSING_REPOSITORY, [MISSING_COMMIT]) === null, "readReleasesHolding must answer null for a repository it cannot read: null is never 'it has no releases'");
    const answer = await host.readReleasesHolding(probe.repository, [MISSING_COMMIT]);
    expect(isObject(answer) && typeof answer.publishes === "boolean" && Array.isArray(answer.held) && Array.isArray(answer.unread), `readReleasesHolding(${probe.repository}) must read { publishes, held, unread }`);
    expect(answer.held.length === 0 && answer.unread.every((commit) => commit === MISSING_COMMIT), "a commit no release has must not be held, and only a commit asked about may be unread");
  }),
  "readUsualDurations answers null for an address that names no job": withFeature("readUsualDurations", "the code host has no readUsualDurations, which is optional (contract 4.17)",
    async ({ host }) => expect(await host.readUsualDurations(NO_JOB) === null, "readUsualDurations must answer null for an address that names no job: null is never 'it never ran'")),
  "readCheckProgress answers null for an address that names no job": withFeature("readCheckProgress", "the code host has no readCheckProgress, which is optional (contract 5.15)",
    async ({ host }) => expect(await host.readCheckProgress(NO_JOB) === null, "readCheckProgress must answer null for an address that names no job: null is never 'no step has finished'")),
  "readJobLine answers null for an organisation it cannot read": withFeature("readJobLine", "the code host has no readJobLine, which is optional (contract 5.19)",
    async ({ host }) => expect(await host.readJobLine(MISSING_ORGANISATION) === null, "readJobLine must answer null for an organisation it cannot read: null is never an empty line")),
  "cancelRuns of no runs cancels nothing and says so": withFeature("cancelRuns", "the code host has no cancelRuns, which is optional (contract 4.17)",
    async ({ host }) => expect(await host.cancelRuns([]) === null && await host.cancelRuns([NO_JOB]) === null, "cancelRuns must answer null for no addresses, and leave out an address that names no run")),
  "listenToPull answers the function that stops it, and tells nothing once stopped": withFeature("listenToPull", "the code host has no listenToPull, which is optional (contract 4.18)", ({ host, probe }) => {
    let told = 0;
    const tell = (): void => { told += 1; };
    const stop = host.listenToPull(probe.pull, { attached: tell, changed: tell, failed: tell });
    expect(typeof stop === "function", "listenToPull must return the function that stops it");
    stop();
    expect(told === 0, "a listener must not be told of anything that never happened");
  }),
  "readBranchCi answers null for a repository it cannot read": withFeature("readBranchCi", "the code host has no readBranchCi, which is optional (contract 1.22)",
    async ({ host }) => expect((await host.readBranchCi(MISSING_REPOSITORY, "main", new Map())) === null, "readBranchCi must answer null for a repository it cannot read: null is never 'the branch ran nothing'")),
  "readBranchCi reads a branch's workflow runs with each job's runner labels and times": withFeatureGiven({ feature: "readBranchCi", detail: "branchCi" }, "the code host has no readBranchCi (optional, contract 1.22) or the probe names no branch with runs", async ({ host, given }) => {
    const { repository, branch } = given;
    const runs = (await host.readBranchCi(repository, branch, new Map()));
    expect(Array.isArray(runs) && runs.length > 0, `readBranchCi(${repository}, ${branch}) must read the runs on the branch`);
    expect(runs.every(isRunRead), "every run must read { id, headSha, createdAt, status: queued | in_progress | completed, jobs }");
    expect(runs.every((run) => run.jobs.every(isJobRead)), "every job must read { labels: strings, startedAt, completedAt }, each time an ISO time or null");
    expect(runs.some((run) => run.jobs.length > 0), "an unsettled run lists its jobs");
    expect(runs.every((run) => run.attempt === undefined || (Number.isSafeInteger(run.attempt) && run.attempt >= 1)), "a run's attempt, where it is reported, is a positive integer");
    const settled = await host.readBranchCi(repository, branch, new Map(runs.map((run) => [run.id, run.attempt ?? 1])));
    expect(Array.isArray(settled) && settled.length === runs.length && settled.every((run) => run.jobs.length === 0), "a run the caller holds as settled comes back with no jobs: the host reads each completed run's jobs once");
  }),
  "readBranchCi reads again a run whose listed attempt is newer than the one the caller holds": withFeatureGiven({ feature: "readBranchCi", detail: "branchCi" }, "the code host has no readBranchCi (optional, contract 1.22) or the probe names no branch with runs; a host of 4.12 or before reports no attempt, and the check then holds of nothing", async ({ host, given }) => {
    const { repository, branch } = given;
    const runs = present(await host.readBranchCi(repository, branch, new Map()), "the CI runs of the branch read from the host");
    if (runs.every((run) => run.attempt === undefined)) return;
    const behind = await host.readBranchCi(repository, branch, new Map(runs.map((run) => [run.id, (run.attempt ?? 1) - 1])));
    expect(Array.isArray(behind) && behind.length === runs.length && behind.every((run, at) => run.status !== "completed" || run.jobs.length === runs[at].jobs.length), "a run listed at an attempt newer than the one the caller holds comes back with its jobs again: a re-run keeps the run's id");
  }),
};
