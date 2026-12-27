/**
 * A runner outage is held as ONE signal, not woken as a hundred reds.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { holdForGithubIncident, githubIncidentOf } from "../../work-gate/causes/org-health-github-incident.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { FakeJob } from "../../plugins/fakes/checks/code-host-gate.ts";
import { summary } from "./work-gate-github-incident.test.support.ts";
import type { GateOrder, HoldOptions, SeenPulls, HoldResult, ReplyKind, StatusReading } from "./work-gate-github-incident.types.ts";

afterEach(() => forgetActivation());

const NOW = Date.parse("2026-10-05T21:00:00Z");
/** The pull requests the last `ordersOf` made orders from: what `holdForGithubIncident` is handed to find the one an order names. */
const seen: SeenPulls = { prs: [] };
const INCIDENT = githubIncidentOf({ status: 200, body: summary() });
const hold = ({ orders, incident, answers, extra = {}, asked = [] }: HoldOptions) => {
  const world = hostHolding(answers);
  const held = holdForGithubIncident(orders, incident, { prs: seen.prs, required: null, nowMs: NOW, ...extra }) as HoldResult;
  asked.push(...world.calls.filter((call) => call.startsWith("actionsJobOf ")).map((call) => call.slice("actionsJobOf ".length)));
  return held;
};
/**
 * Puts the fake code host in place of GitHub, holding `answers`: `actions/jobs/<id>` is an Actions job, `actions/runs?event=merge_group` the queue's runs and `actions/runs/<id>/jobs` the jobs of one run.
 * `asked` lists each Actions job read by id.
 * @param answers the fake reply for each GitHub path the tests read, keyed by that path
 */
function hostHolding(answers: Record<string, unknown>) {
  const host = createFakeCodeHost();
  const { gate } = host.rowsWorld;
  for (const [path, answer] of Object.entries(answers)) {
    const reply = replyKindOf(path);
    if (reply.kind === "job") gate.actionsJobs.set(reply.id, answer as FakeJob);
    else if (reply.kind === "runJobs") gate.mergeGroupJobs.set(Number(reply.id), answer as FakeJob[]);
    else if (reply.kind === "runs") gate.mergeGroupRuns = answer as typeof gate.mergeGroupRuns;
  }
  substituteCodeHost(host);
  return host.rowsWorld;
}

function replyKindOf(path: string): ReplyKind {
  const job = /^actions\/jobs\/(\d+)$/.exec(path)?.[1];
  if (job !== undefined) return { kind: "job", id: job };
  const runJobs = /^actions\/runs\/(\d+)\/jobs$/.exec(path)?.[1];
  if (runJobs !== undefined) return { kind: "runJobs", id: runJobs };
  return { kind: path === "actions/runs?event=merge_group" ? "runs" : "other", id: "" };
}

test("only the three orders of the row are touched: another cause under the incident goes out unchanged", () => {
  const other = [{ session: "ceo", cause: "answer-owed", subject: "row-7", discriminator: "7", prompt: "x", causeKey: "ceo/answer-owed/row-7" }];
  assert.deepEqual(hold({ orders: other as GateOrder[], incident: INCIDENT, answers: {} }).orders, other);
});

const body = (components: object[]) => JSON.stringify({ components, incidents: [] });

const state = (components: object[]) => (githubIncidentOf({ status: 200, body: body(components) }) as StatusReading).state;

test("a degraded component beside an unknown status is still an incident; any of the row's three components counts, and Copilot does not", () => {
  assert.equal(state([{ name: "Actions", status: "operational" }, { name: "API Requests", status: "partial_outage" }, { name: "Git Operations", status: "operational" }]), "incident");
  assert.equal(state([{ name: "Actions", status: "operational" }, { name: "API Requests", status: "operational" }, { name: "Git Operations", status: "major_outage" }]), "incident");
  assert.equal(state([{ name: "Actions", status: "degraded_performance" }, { name: "API Requests", status: "weird" }, { name: "Git Operations", status: "operational" }]), "incident");
  assert.equal(state([{ name: "Actions", status: "operational" }, { name: "API Requests", status: "operational" }, { name: "Git Operations", status: "operational" },
    { name: "Copilot", status: "major_outage" }]), "clear");
});
