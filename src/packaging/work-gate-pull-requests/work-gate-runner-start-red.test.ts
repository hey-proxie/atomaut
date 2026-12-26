// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the fake code host's rows stand for GitHub (A11-160, step 6) and `orgHealthNow` is handed the clock, the last merge, the fleet and the waits; nothing reaches GitHub, git or herdr
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { decide } from "../../work-gate/tick/tick-decisions-and-flags.ts";
import { holdForGithubIncident, githubIncidentOf } from "../../work-gate/causes/org-health-github-incident.ts";
import { orgHealthNow } from "../../work-gate/org-health.ts";
import { withPrOwners } from "../../work-gate/pr-owners.ts";
import { workGateSource } from "../../lib/source-reading/work-gate-source.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { Incident, Order } from "./work-gate-runner-start-red.types.ts";

afterEach(() => forgetActivation());


const NOW = Date.parse("2026-10-05T23:00:00Z");
const MINUTE = 60_000;
const ago = (minutes: number) => new Date(NOW - minutes * MINUTE).toISOString();
const RED_PR_SIGNAL = "red-pr-unattended";
/** Past the red-PR signal's two hours, so a red that counts trips it. */
const THREE_HOURS = 180;
const RUN = "https://github.com/a11ign/a11ign/actions/runs/900";

/**
 * A check run of the pull request's rollup. Its conclusion is `TIMED_OUT` in the tests, because `red-pr.ts`'s `RED_CONCLUSIONS` has no `CANCELLED`, so a cancelled check is no red to the signal at all.
 * @param conclusion the check run's conclusion, as GitHub reports it
 * @param jobId the Actions job the check ran, by id
 */
const check = (conclusion: string, jobId: number) => ({
  name: "gate", status: "COMPLETED", conclusion, startedAt: ago(THREE_HOURS + 10), completedAt: ago(THREE_HOURS), detailsUrl: `${RUN}/job/${jobId}`, workflowName: "ci",
});
const prOf = (rollup: object[]) => ({
  number: 3709, headRefOid: "0123abcd00000000", isDraft: false, headRefName: "agent/some-slug-3709", labels: [{ name: "session:worker-3709" }],
  author: { login: "a11ign-ai-workers" }, isCrossRepository: false, closingIssuesReferences: [], comments: [], reviews: [], reviewDecision: "APPROVED", statusCheckRollup: rollup,
});
const NEVER_STARTED = { conclusion: "cancelled", runner_name: "", steps: 0 };
const RAN = { conclusion: "failure", runner_name: "GitHub Actions 1000051907", steps: 12 };

const summary = (actions: string) => JSON.stringify({
  components: [{ name: "Actions", status: actions }, { name: "API Requests", status: "operational" }, { name: "Git Operations", status: "operational" }],
  incidents: actions === "operational" ? [] : [{ id: "3q1yb5m7ltvb", name: "Incident with Actions", status: "investigating", components: [{ name: "Actions" }] }],
});
const INCIDENT = githubIncidentOf({ status: 200, body: summary("degraded_performance") });
const CLEAR = githubIncidentOf({ status: 200, body: summary("operational") });

/**
 * `main`'s chain for one pull request: the orders `decide` makes, what the hold withholds of them, and `orgHealthNow`'s reading of the result.
 * @param pr the pull request, as the code host reads it
 * @param incident GitHub's Actions incident reading, or the clear one
 * @param jobs the Actions jobs GitHub holds, by job id
 */
function redPrSignal(pr: ReturnType<typeof prOf>, incident: Incident, jobs: Record<string, typeof NEVER_STARTED>) {
  const rows = [{ number: 3709, labels: [{ name: "in-progress" }, { name: "session:worker-3709" }] }];
  const prs = withPrOwners([pr] as never, rows as never, { stampOf: () => null });
  const decided = decide({ prs, readyRows: [], openRows: rows, nowMs: NOW } as never) as Order[];
  hostWithJobs(jobs);
  const { held } = holdForGithubIncident(decided, incident, { prs, required: null, nowMs: NOW });
  const decideArguments = { prs, required: [], readyRows: [], prFiles: new Map(), rowBranches: [], openRows: rows, primaryDrift: null, claimRefusals: [] };
  const orders = orgHealthNow({ prsRead: [pr], readyRead: [], openRowsRead: rows, decideArgs: decideArguments, decided, held } as never,
    { now: NOW, lastMergedAt: () => NOW - MINUTE, log: () => {}, readCaptures: (() => undefined) as never, readLabJobs: () => [],
      readWaits: (() => ({ facts: new Map(), stale: [], bare: [], manual: 0 })) as never, teamAccess: () => undefined }) as Order[];
  return { ordered: decided.filter((o) => o.cause === "pr-checks-failing").length, held: held.length, signals: orders.filter((o) => o.subject === RED_PR_SIGNAL) };
}

/**
 * The fake code host with the Actions jobs GitHub holds, by job id; a job it holds none of is refused, which no order may be held on.
 * @param jobs the Actions jobs GitHub holds, by job id
 */
function hostWithJobs(jobs: Record<string, typeof NEVER_STARTED>): void {
  const host = createFakeCodeHost();
  for (const [id, job] of Object.entries(jobs)) host.rowsWorld.gate.actionsJobs.set(id, job);
  substituteCodeHost(host);
}

test("CONTROL: with no incident a red that never started is red-pr-unattended after three hours -- or every 'no signal' below is vacuous", () => {
  const seen = redPrSignal(prOf([check("TIMED_OUT", 111)]), CLEAR, { "111": NEVER_STARTED });
  assert.equal(seen.ordered, 1, "the gate orders the red");
  assert.equal(seen.held, 0);
  assert.equal(seen.signals.length, 1, "and the signal counts it");
});

test("DONE-WHEN 1: under an incident a red whose only failure is a runner start is held, and raises NO red-pr-unattended signal at three hours", () => {
  const seen = redPrSignal(prOf([check("TIMED_OUT", 111)]), INCIDENT, { "111": NEVER_STARTED });
  assert.equal(seen.ordered, 1, "control: it is an order without the hold");
  assert.equal(seen.held, 1, "the gate holds it");
  assert.deepEqual(seen.signals, []);
});

test("DONE-WHEN 2: under the SAME incident a PR whose check RAN and failed still raises the signal", () => {
  const seen = redPrSignal(prOf([check("FAILURE", 444)]), INCIDENT, { "444": RAN });
  assert.equal(seen.held, 0, "the gate does not hold a red that ran");
  assert.equal(seen.signals.length, 1);
});

test("DONE-WHEN 3: it clears itself -- the same PR, the same jobs, the incident gone: the red counts again with nothing removed", () => {
  const pr = prOf([check("TIMED_OUT", 111)]);
  const jobs = { "111": NEVER_STARTED };
  assert.deepEqual(redPrSignal(pr, INCIDENT, jobs).signals, [], "held while the incident stands");
  assert.equal(redPrSignal(pr, CLEAR, jobs).signals.length, 1, "counted the tick after it clears");
});

test("DONE-WHEN 4: a red the gate cannot classify is NOT excused -- an unreadable job under an incident still raises the signal", () => {
  const seen = redPrSignal(prOf([check("TIMED_OUT", 111)]), INCIDENT, {});
  assert.equal(seen.held, 0, "the job read was refused, so the gate does not hold it");
  assert.equal(seen.signals.length, 1);
});

test("the gate's `main` hands orgHealthNow the hold's own `held`, so the chain above is the one that runs", () => {
  const source = workGateSource();
  const call = /orgHealthTogether\(\{[^}]*\}/.exec(source)?.[0] ?? "";
  assert.match(call, /\bheld: incident\.held\b/, "main must pass the held orders; without it a held red trips the red-PR signal again");
});
