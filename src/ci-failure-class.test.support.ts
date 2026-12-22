/**
 * Split out of `src/ci-failure-class.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: ESC, HOST, INSTALL_ERROR, JEV, Job, NOW, NO_GH, PR, Reply, SHA, STALE_LOG, answer, checkOf, ciWorld, closedIncident, codeHost, failedStepOf, failure, fakeFetch, fourRedHolds, incidentsOf, installJob, jobRun, jobUrl, log, openBehind, redLog, redOrder, redPr, rig, seedJobs, withTriage.
 */
// @ts-check

import {
  SHARED_FAILURE_LABEL, type CiFailure, type RedCheck, type RedPr, type Run,
} from "./ci-failure-class.ts";
import { type DecisionDeps } from "./decision-provider.ts";
import { parseHostConfig } from "./host-config.ts";
import { freshState } from "./triage-provider.ts";
import { substituteCodeHost } from "./plugins/active.ts";
import { createFakeCodeHost } from "./plugins/fakes/code-host.ts";
import type { FakeRowsWorld } from "./plugins/fakes/code-host-rows.ts";
import { fakeRow } from "./plugins/fakes/code-host-rows.ts";

export const HOST = JSON.stringify({
  schema: 1, home: "/h", binDir: "/h/bin", primary: "a", projects: [{ id: "a", checkout: "/h/a" }],
  gh: { workers: "/h/w", leads: "/h/l", leadsHeader: [], leadsWorkspaces: [] },
});

export const withTriage = (triage?: unknown) => parseHostConfig(triage === undefined ? HOST : JSON.stringify({ ...JSON.parse(HOST), triage }));

export const JEV = { provider: "jev", keyPath: "/fake/key", minConfidence: 0.9 };

export const failure = (over: Partial<CiFailure> = {}): CiFailure => ({
  errorLines: ["AssertionError [ERR_ASSERTION]: expected 3, got 4", "    at src/thing.test.ts:12"],
  redOnMain: false, redOnOtherPrs: false, readsOutsideRepository: false, rateLimitOrRunnerLost: false, rerunAlready: false,
  ...over,
});

export type Reply = { status?: number; body?: unknown; throws?: boolean };

export const answer = (choice: string, confidence = 0.95) => ({ answers: { class: { type: "choice", choice, probabilities: {}, confidence } } });

export function rig(opts: { triage?: unknown; on?: boolean; reply?: Reply; readKey?: (path: string) => string } = {}) {
  const net = fakeFetch(opts.reply ?? { body: answer("flaky") });
  const lines: string[] = [];
  const deps: DecisionDeps = {
    host: withTriage("triage" in opts ? opts.triage : JEV), fetch: net.fn, state: freshState(), timeoutMs: 50, diagnostic: (line) => lines.push(line),
    readKey: opts.readKey ?? (() => "FAKE-KEY"), switches: { "ci-failure-class": opts.on ?? true },
  };
  return { deps, net, lines };
}

export function fakeFetch(reply: Reply) {
  const calls: { body: any }[] = [];
  const fn = (async (_url: string, init: any) => {
    calls.push({ body: JSON.parse(init.body) });
    if (reply.throws) throw new Error("connection refused");
    return { ok: (reply.status ?? 200) < 400, status: reply.status ?? 200, json: async () => reply.body };
  }) as unknown as typeof fetch;
  return { fn, calls };
}

export const SHA = "abcdef12".padEnd(40, "0");

export const NOW = Date.parse("2026-10-10T12:00:00Z");

export const ESC = "\u001b";

export const PR = { repo: "o/r", number: 77, head8: "abcdef12" };

export /** The runner the live tool hands the code host's operations. The fake acts on its world and never calls it, so it throws if it ever is. */
const NO_GH: Run = () => { throw new Error("the fake code host runs nothing"); };

export /** The fake code host in place with the red check of pull request #77 of o/r at `SHA`: a workflow run of `attempt` attempts, and a job whose log is `log`. What `readCiFailure` reads of GitHub is this. */
function redLog(log: string, attempt = 1): Run {
  codeHost().tail.classes.failingChecksOf.set("o/r#77", { headSha: SHA, read: { branch: "agent/x-77", workflow: "CI", runAttempt: attempt, log } });
  return NO_GH;
}

export /** The fake code host in place, and its world. */
function codeHost(): FakeRowsWorld {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  return host.rowsWorld;
}

export const INSTALL_ERROR = "2026-10-11T09:42:11.123Z ##[error]npm ERR! 404 Not Found - GET https://registry/agent-org-0.155.4.tgz";

export type Job = { steps: { name: string; conclusion: string }[]; log: string };

export const jobUrl = (job: number) => `https://github.com/a11ign/a11ign/actions/runs/${job + 1000}/job/${job}`;

export const redPr = (number: number, job: number, check = "checks"): RedPr =>
  ({ ref: `pr-${number}`, repo: "a11ign/a11ign", number, checks: [{ name: check, detailsUrl: jobUrl(job), completedAt: "2026-10-11T09:50:00Z" }] });

export const redOrder = (number: number) => ({ cause: "pr-checks-failing", subject: `pr-${number}`, session: `worker-${number}`, discriminator: "red" });

export /** The step a job failed at, which is what the code host reads of a job's steps. */
const failedStepOf = (job: Job): string | null => job.steps.find((step) => step.conclusion === "failure")?.name ?? null;

export const seedJobs = (world: FakeRowsWorld, jobs: Record<number, Job>): void => {
  for (const [id, job] of Object.entries(jobs)) world.tail.classes.jobs.set(id, { failedStep: failedStepOf(job), log: job.log });
};

export const incidentsOf = (world: FakeRowsWorld) => [...world.rows.values()].filter((row) => row.labels.includes(SHARED_FAILURE_LABEL));

export /** An open pull request of the project that is `behind` commits behind its base. */
function openBehind(world: FakeRowsWorld, refs: string[], { behind = 3, refuse = {} }: { behind?: number; refuse?: Record<string, string> } = {}): void {
  for (const ref of refs) world.tail.classes.refreshPulls.set(ref, { open: true, mergedAt: null, behindBy: behind, updateRefusal: refuse[ref] ?? null });
}

export /** A CLOSED incident row whose closing pull request `fix` (in `a11ign/agent-org`) merged at `mergedAt` (null: it did not). */
function closedIncident(world: FakeRowsWorld, { number, body, fix, mergedAt }: { number: number; body: string; fix: number; mergedAt: string | null }): void {
  world.rows.set(number, fakeRow(world, number, { state: "CLOSED", body, labels: [SHARED_FAILURE_LABEL], closedAt: new Date(world.now()).toISOString() }));
  world.tail.classes.closedBy.set(number, [{ number: fix, repo: "a11ign/agent-org" }]);
  world.tail.classes.refreshPulls.set(`a11ign/agent-org#${fix}`, { open: false, mergedAt, behindBy: 0, updateRefusal: null });
}

export const installJob = (): Job => ({ steps: [{ name: "Set up job", conclusion: "success" }, { name: "Install agent-org", conclusion: "failure" }], log: `${INSTALL_ERROR}\n` });

export const log = () => {};

export /** Four red PRs, each with its own install job, and the orders that hold them: the shared-failure tick reads these. */
function fourRedHolds() {
  const numbers = [4969, 4977, 5001, 5008];
  const world = ciWorld(Object.fromEntries(numbers.map((n, i) => [11 + i, installJob()])));
  const prs = numbers.map((n, i) => redPr(n, 11 + i));
  const orders = numbers.map(redOrder);
  return { world, prs, orders };
}

export /** The fake code host in place with `jobs` by job id: what the code host reads of the red checks' jobs. */
function ciWorld(jobs: Record<number, Job> = {}): FakeRowsWorld {
  const world = codeHost();
  seedJobs(world, jobs);
  return world;
}

export /** The fake code host in place with job 77: it failed at `failedStep` and its log is `log`. */
const jobRun = (failedStep: string, ...log: string[]): Run => {
  ciWorld({ 77: { steps: [{ name: failedStep, conclusion: "failure" }], log: log.join("\n") } });
  return NO_GH;
};

export const checkOf = (name: string): RedCheck => ({ name, detailsUrl: jobUrl(77) });

export const STALE_LOG = [
  "ACCEPTANCE-SOURCE: none (the diff could not be read, so no file added under .acceptance/ was found and its author a11ign-workers[bot] is not exempt)",
  "MUTATION: UNCHECKED -- could not read the diff (the merge commit this run checked out is not a parent-bearing merge: re-push or update the branch; a rerun reuses it).",
].join("\n");
