// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the fake code host's rows stand for GitHub (A11-160, step 6), and the status page is a local server; nothing reaches GitHub, git or herdr
/**
 * A runner outage is held as ONE signal, not woken as a hundred reds.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareCodeUnits } from "./lib/code-unit-order.ts";
import { decide } from "./work-gate/tick/tick-decisions-and-flags.ts";
import { holdForGithubIncident, githubIncidentOf, githubIncidentOrder, startGithubStatus, GITHUB_STATUS_TIMEOUT_MS } from "./work-gate/causes/org-health-github-incident.ts";
import { workGateSource } from "./lib/work-gate-source.ts";
import { forgetActivation, substituteCodeHost } from "./plugins/active.ts";
import { createFakeCodeHost } from "./plugins/fakes/code-host.ts";
import type { FakeJob } from "./plugins/fakes/code-host-gate.ts";
import type { GateOrder, HoldOptions, SeenPulls, HoldResult, ReplyKind, ServedPage, StaleStatusCase, StatusPageCase, StatusReading, SummaryOptions } from "./work-gate-github-incident.types.ts";

afterEach(() => forgetActivation());


const NOW = Date.parse("2026-10-05T21:00:00Z");
const MINUTE = 60_000;
const ago = (minutes: number) => new Date(NOW - minutes * MINUTE).toISOString();
const RUN = "https://github.com/a11ign/a11ign/actions/runs/900";

const check = (name: string, over: Record<string, unknown> = {}) => ({
  name, status: "COMPLETED", conclusion: "SUCCESS", startedAt: ago(30), completedAt: ago(20), detailsUrl: `${RUN}/job/111`, workflowName: "ci", ...over,
});
const prOf = (over: Record<string, unknown> = {}) => ({
  number: 3709, headRefOid: "0123abcd00000000", isDraft: false, headRefName: "agent/some-slug-3709", labels: [{ name: "session:worker-3709" }],
  author: { login: "a11ign-ai-workers" }, isCrossRepository: false, closingIssuesReferences: [], comments: [], reviews: [], reviewDecision: "APPROVED", statusCheckRollup: [check("gate")], ...over,
});
/** The pull requests the last `ordersOf` made orders from: what `holdForGithubIncident` is handed to find the one an order names. */
const seen: SeenPulls = { prs: [] };
const ordersOf = (...prs: object[]) => { seen.prs = prs; return decide({ prs, readyRows: [], nowMs: NOW }) as GateOrder[]; };

/**
 * The three components the row names, each `operational` unless a test says otherwise, as `summary.json` carries them.
 * @param options what the summary reports
 * @param options.actions the status the Actions component reports
 * @param options.extra fields spread over the summary last, so they replace its own, such as the incidents
 */
const summary = (options: SummaryOptions = {}) => {
  const { actions = "degraded_performance", extra = {} } = options;
  return JSON.stringify({
    components: [{ name: "Actions", status: actions }, { name: "API Requests", status: "operational" }, { name: "Git Operations", status: "operational" },
      { name: "Copilot", status: "major_outage" }],
    incidents: [{ id: "3q1yb5m7ltvb", name: "Incident with Actions", status: "investigating", components: [{ name: "Actions" }] }], ...extra,
  });
};
const INCIDENT = githubIncidentOf({ status: 200, body: summary() });
const CLEAR = githubIncidentOf({ status: 200, body: summary({ actions: "operational", extra: { incidents: [] } }) });

/** What GitHub holds for a job id or a run id; anything else is a refusal, which no order may be held on. */
const NEVER_STARTED = { conclusion: "cancelled", runner_name: "", steps: 0 };
const RAN = { conclusion: "failure", runner_name: "GitHub Actions 1000051907", steps: 12 };

const hold = ({ orders, incident, answers, extra = {}, asked = [] }: HoldOptions) => {
  const world = hostHolding(answers);
  const held = holdForGithubIncident(orders, incident, { prs: seen.prs, nowMs: NOW, ...extra }) as HoldResult;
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

const cancelledRed = () => prOf({ statusCheckRollup: [check("gate", { conclusion: "CANCELLED", detailsUrl: `${RUN}/job/111` })] });
const timedOutRed = () => prOf({ number: 3710, headRefOid: "4444abcd00000000",
  statusCheckRollup: [check("ts / run", { conclusion: "TIMED_OUT", detailsUrl: `${RUN}/job/222` })] });
const queuedPastBound = () => prOf({ number: 3711, headRefOid: "5555abcd00000000",
  statusCheckRollup: [check("gate", { status: "QUEUED", conclusion: "", startedAt: ago(75), completedAt: null, detailsUrl: `${RUN}/job/333` })] });
const ejectedPr = () => prOf({ number: 3, repo: "a11ign/toolchain", repoKey: "toolchain",
  ejection: { removedAt: "2026-10-05T20:42:05Z", runId: 37369397990, failingTests: null } });
const JOBS = { "actions/jobs/111": NEVER_STARTED, "actions/jobs/222": NEVER_STARTED };

test("control: without an incident each fixture IS an order -- or every hold below is vacuous", () => {
  const orders = ordersOf(cancelledRed(), timedOutRed(), queuedPastBound());
  assert.deepEqual(orders.map((o) => [o.cause, o.subject]).toSorted((left, right) => compareCodeUnits(left.join(","), right.join(","))), [["pr-checks-failing", "pr-3709"], ["pr-checks-failing", "pr-3710"], ["pr-checks-failing", "pr-3711"]]);
});

test("DONE-WHEN 1: under an incident a job cancelled with no steps, a check that timed out unstarted and a PR queued past its bound send NO order, and ONE signal names the incident", () => {
  const orders = ordersOf(cancelledRed(), timedOutRed(), queuedPastBound());
  const { orders: kept, held } = hold({ orders, incident: INCIDENT, answers: JOBS });
  assert.deepEqual(kept, []);
  assert.deepEqual(held.map((h) => h.subject).toSorted(compareCodeUnits), ["pr-3709", "pr-3710", "pr-3711"]);
  const signals = githubIncidentOrder(INCIDENT, held) as GateOrder[];
  assert.equal(signals.length, 1, "one signal, not one per row");
  assert.equal(signals[0].cause, "org-health", "no new order kind: an existing cause carries it");
  assert.equal(signals[0].subject, "github-incident");
  assert.equal(signals[0].session, "ceo");
  assert.match(signals[0].prompt, /Incident with Actions/);
  for (const subject of ["pr-3709", "pr-3710", "pr-3711"]) assert.match(signals[0].prompt, new RegExp(subject), "a hold is never silent: the signal names what it holds");
  assert.equal(signals[0].causeKey, "ceo/org-health/github-incident/3q1yb5m7ltvb", "keyed on the incident, so a second tick of it is the same order");
});

test("DONE-WHEN 1: a merge-queue ejection whose only failing job has an empty steps list is held (a11ign/toolchain#3, measured)", () => {
  const orders = ordersOf(ejectedPr()).filter((o) => o.cause === "pr-checks-failing");
  assert.equal(orders.length, 1, "control: the ejection IS an order without the incident");
  assert.match(orders[0].causeKey, /\/ejected\/2026-10-05T20:42:05Z$/);
  const answers = {
    "actions/runs?event=merge_group": [{ id: 37369397990, head_branch: "gh-readonly-queue/main/pr-3-2e3cae9ca091", created_at: "2026-10-05T20:23:10Z" }],
    "actions/runs/37369397990/jobs": [NEVER_STARTED],
  };
  const { orders: kept, held } = hold({ orders, incident: INCIDENT, answers: answers, extra: { prs: [ejectedPr()] } });
  assert.deepEqual(kept, []);
  assert.equal(held.length, 1);
});

test("DONE-WHEN 2: under the SAME incident a check that RAN and failed still goes out as pr-checks-failing", () => {
  const ranRed = prOf({ statusCheckRollup: [check("gate", { conclusion: "FAILURE", detailsUrl: `${RUN}/job/444` })] });
  const orders = ordersOf(ranRed);
  assert.equal(orders.length, 1);
  const { orders: kept, held } = hold({ orders, incident: INCIDENT, answers: { "actions/jobs/444": RAN } });
  assert.deepEqual(kept, orders);
  assert.deepEqual(held, []);
});

test("DONE-WHEN 2: a red made of an unstarted job AND one that ran goes out -- every red check must be a runner start to be held", () => {
  const mixed = prOf({ statusCheckRollup: [check("gate", { conclusion: "CANCELLED", detailsUrl: `${RUN}/job/111` }),
    check("ts / run", { conclusion: "FAILURE", detailsUrl: `${RUN}/job/444` })] });
  const orders = ordersOf(mixed);
  assert.equal(orders.length, 1);
  assert.deepEqual(hold({ orders, incident: INCIDENT, answers: { ...JOBS, "actions/jobs/444": RAN } }).orders, orders);
});

test("DONE-WHEN 6: a failure the gate cannot classify is NOT held -- an unreadable job, a check with no job link, an ejection with no run, a check that is running", () => {
  const unreadable = ordersOf(cancelledRed());
  assert.deepEqual(hold({ orders: unreadable, incident: INCIDENT, answers: {} }).orders, unreadable, "the job read was refused");
  const noLink = ordersOf(prOf({ statusCheckRollup: [check("gate", { conclusion: "CANCELLED", detailsUrl: "https://example.com/status/1" })] }));
  assert.equal(noLink.length, 1);
  assert.deepEqual(hold({ orders: noLink, incident: INCIDENT, answers: JOBS }).orders, noLink, "not an Actions job: nothing to read steps from");
  const ejected = ordersOf(ejectedPr()).filter((o) => o.cause === "pr-checks-failing");
  assert.deepEqual(hold({ orders: ejected, incident: INCIDENT, answers: { "actions/runs?event=merge_group": [] }, extra: { prs: [ejectedPr()] } }).orders, ejected, "no run found for the ejection");
  const running = check("gate", { status: "IN_PROGRESS", conclusion: "", startedAt: ago(75), completedAt: null });
  const hanging = ordersOf(prOf({ statusCheckRollup: [running] }));
  assert.equal(hanging.length, 1, "control: a hung check is an order");
  assert.deepEqual(hold({ orders: hanging, incident: INCIDENT, answers: {} }).orders, hanging, "IN_PROGRESS ran: a hang is the owner's");
});

test("a job that never started needs both: steps AND no runner -- a cancelled job that had a runner ran something", () => {
  const orders = ordersOf(cancelledRed());
  assert.deepEqual(hold({ orders, incident: INCIDENT, answers: { "actions/jobs/111": { conclusion: "cancelled", runner_name: "GitHub Actions 1", steps: 0 } } }).orders, orders);
  assert.deepEqual(hold({ orders, incident: INCIDENT, answers: { "actions/jobs/111": { conclusion: "cancelled", runner_name: "", steps: 3 } } }).orders, orders);
});

test("only the three orders of the row are touched: another cause under the incident goes out unchanged", () => {
  const other = [{ session: "ceo", cause: "answer-owed", subject: "row-7", discriminator: "7", prompt: "x", causeKey: "ceo/answer-owed/row-7" }];
  assert.deepEqual(hold({ orders: other as GateOrder[], incident: INCIDENT, answers: {} }).orders, other);
});

function assertUnreadingHoldsNothing(envelope: unknown, orders: GateOrder[]) {
  const reading = githubIncidentOf(envelope as never);
  assert.equal((reading as StatusReading).state, "unknown", JSON.stringify(envelope));
  assert.deepEqual(hold({ orders, incident: reading, answers: JOBS }).orders, orders);
  assert.deepEqual(githubIncidentOrder(reading, []), []);
}

test("DONE-WHEN 3: a fetch that timed out, returned non-JSON, an HTTP error or a status the gate does not know is UNKNOWN: no signal, nothing held", () => {
  const unreadings = [{ error: "TimeoutError" }, { status: 200, body: "<html>bad gateway</html>" }, { status: 503, body: summary() },
    { status: 200, body: summary({ actions: "on_fire" }) }, { status: 200, body: JSON.stringify({ components: [] }) }, { status: 200, body: "null" }, null, undefined];
  const orders = ordersOf(cancelledRed());
  for (const envelope of unreadings) assertUnreadingHoldsNothing(envelope, orders);
  assert.equal((INCIDENT as StatusReading).state, "incident", "control: the same parser does read an incident");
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

test("DONE-WHEN 4: it clears itself -- the next reading with every component operational delivers what was held, with no label or file to remove", () => {
  const orders = ordersOf(cancelledRed(), queuedPastBound());
  const during = hold({ orders, incident: INCIDENT, answers: JOBS });
  assert.deepEqual(during.orders, [], "tick 1, inside the incident");
  const calls: string[] = [];
  const after = hold({ orders, incident: CLEAR, answers: JOBS, extra: {}, asked: calls });
  assert.deepEqual(after.orders, orders, "tick 2, the first after it clears: the held orders go out, whole");
  assert.deepEqual(after.held, []);
  assert.deepEqual(calls, [], "and clearing costs no call: the same status reading is the whole of it");
  assert.deepEqual(githubIncidentOrder(CLEAR, []), [], "no signal once clear");
});

test("a held order is classified once per job per tick, however many orders name the same job", () => {
  const calls: string[] = [];
  const twin = prOf({ number: 3712, headRefOid: "6666abcd00000000" });
  const orders = ordersOf(cancelledRed(), { ...twin, statusCheckRollup: cancelledRed().statusCheckRollup });
  assert.equal(orders.length, 2);
  hold({ orders, incident: INCIDENT, answers: JOBS, extra: {}, asked: calls });
  assert.deepEqual(calls, ["111"], "one read of job 111, though two orders name it");
});

/**
 * The status page, as a CHILD process: `settle()` blocks the gate's own thread until the bound, so a server in the test's process could never answer it.
 * That is also the real shape -- the fetch is a separate process precisely so the gate's synchronous reads do not stand in its way.
 */
const SERVER = `const http = require("node:http");
const [body, delay] = process.argv.slice(1);
const server = http.createServer((_req, res) => setTimeout(() => res.end(body), Number(delay))).listen(0, "127.0.0.1", () => console.log(server.address().port));`;
const serve = (body: string, delayMs = 0) => new Promise<ServedPage>((done) => {
  const child = spawn(process.execPath, ["-e", SERVER, body, String(delayMs)], { stdio: ["ignore", "pipe", "inherit"] });
  child.stdout.once("data", (port) => done({ url: `http://127.0.0.1:${String(port).trim()}/summary.json`, stop: () => child.kill() }));
});

function assertSlowPageReadsUnknown({ url, directory }: StatusPageCase) {
  assert.equal(GITHUB_STATUS_TIMEOUT_MS, 3000);
  const began = performance.now();
  const status = startGithubStatus({ url, timeoutMs: 300, file: join(directory, "status.json") });
  const firstRead = performance.now() - began;
  assert.ok(firstRead < 250, `starting the fetch took ${Math.round(firstRead)} ms; it must not wait for the page`);
  const reading = status.settle() as StatusReading;
  assert.equal(reading.state, "unknown", "no answer by the bound is unknown, never a hold");
  assert.ok(performance.now() - began < 1500, "and it did not wait for the 2 s answer");
}

test("DONE-WHEN 5: the bound is 3 s, and a status page that takes longer starts WITHOUT delaying the first read and reads UNKNOWN at its bound", async () => {
  const { url, stop } = await serve(summary(), 2000);
  const directory = mkdtempSync(join(tmpdir(), "github-incident-"));
  try {
    assertSlowPageReadsUnknown({ url, directory });
  } finally {
    stop();
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertFastPageRead({ url, directory }: StatusPageCase) {
  const status = startGithubStatus({ url, timeoutMs: 3000, file: join(directory, "status.json") });
  const reading = status.settle() as StatusReading;
  assert.equal(reading.state, "incident");
  assert.equal(reading.name, "Incident with Actions");
  assert.equal(typeof reading.wallMs, "number");
  assert.ok((reading.wallMs ?? Infinity) < 1000, `the call took ${reading.wallMs} ms`);
}

test("a fast status page is read by the child while the gate does its own reads, and the wall of the call comes back as a number", async () => {
  const { url, stop } = await serve(summary());
  const directory = mkdtempSync(join(tmpdir(), "github-incident-"));
  try {
    assertFastPageRead({ url, directory });
  } finally {
    stop();
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertStaleReadingNeverStands({ url, stop, file }: StaleStatusCase) {
  const first = startGithubStatus({ url, timeoutMs: 3000, file });
  assert.equal((first.settle() as StatusReading).state, "clear");
  const stale = readFileSync(file, "utf8");
  stop();
  const second = startGithubStatus({ url: "http://127.0.0.1:1/unreachable", timeoutMs: 300, file });
  assert.equal((second.settle() as StatusReading).state, "unknown", `an old answer (${stale.slice(0, 30)}...) must not stand in for a refused one`);
}

test("a reading left by an EARLIER tick is never this tick's: the file is matched to the tick that asked for it", async () => {
  const { url, stop } = await serve(summary({ actions: "operational", extra: { incidents: [] } }));
  const directory = mkdtempSync(join(tmpdir(), "github-incident-"));
  const file = join(directory, "status.json");
  try {
    assertStaleReadingNeverStands({ url, stop, file });
  } finally {
    stop();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("main starts the fetch before its first read, and settles it only after the orders are decided", () => {
  const source = workGateSource();
  const main = source.slice(source.indexOf("\nfunction main() {"));
  const started = main.indexOf("startGithubStatus(");
  assert.ok(started > 0, "main must start the fetch");
  assert.ok(started < main.indexOf("diskHeadroomTick()"), "before the first read of the tick");
  assert.ok(started < main.indexOf("readPrs()"));
  assert.ok(main.indexOf("holdForIncidentNow(") > main.indexOf("decideAndTap("), "and the hold reads what was decided");
});
