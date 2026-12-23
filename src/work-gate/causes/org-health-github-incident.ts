import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { newestPerName } from "../../newest-check-run.ts";
import { sharedFailureTick, type RedPr } from "../../ci-failure-class.ts";
import { subjectRef } from "../../review/review-attribution.ts";
import { machineryCanaryTick, readCanaryOptions, realCanaryIo, type Suppression, type CanaryIo } from "../../org-health.ts";
import { readClaimRefusals } from "../../org-health/claim-and-tick-readings.ts";
import type { ReleaseRuns } from "../../org-health/sweep-readings.ts";
import { type UnarmedFacts, hungCheckOf } from "../pr-orders/pr-gate-readings.ts";
import { blockingChecks, checksSettledGreen } from "../pr-state.ts";
import { defaultRun, repoNow } from "../reads/read-memo-and-exit.ts";
import { rows } from "../../plugins/rows.ts";
import { REVIEWER_STATE_DIR } from "../vocabulary.ts";
import { accountAuthoringTimes, type AuthorLedger } from "../../gh-author-fallback.ts";
import { GITHUB_ROLES, type GithubRole, homeHostConfig, roleIdentity, type HostConfig } from "../../host-config.ts";
import { REVIEWER_GH_CONFIG_DIR } from "../../review/review-trust.ts";
import { GITHUB_STATUS_URL } from "../github-status-url.ts";

export { GITHUB_STATUS_URL };

/**
 * The bound on the status call, 3 s at most. It fails open: a late or failed read holds nothing.
 */
export const GITHUB_STATUS_TIMEOUT_MS = 3000;

const GITHUB_STATUS_FILE = "github-status.json";

/** The worker's own boot is not the fetch's wall, and the reader gives it this much beyond the bound before it calls the answer absent. */
const GITHUB_STATUS_GRACE_MS = 500;

const GITHUB_STATUS_POLL_MS = 25;

/** The row's three: a job that cannot START (Actions), cannot be READ (API Requests) or cannot be PUSHED to (Git Operations). Copilot, Pages and the rest are not runner starts. */
const INCIDENT_COMPONENTS = Object.freeze(["Actions", "API Requests", "Git Operations"]);

/** Every status the page has reported for a component. One outside this set is a page the gate does not understand, which is UNKNOWN and never an incident. */
const COMPONENT_STATUSES = Object.freeze(["operational", "degraded_performance", "partial_outage", "major_outage", "under_maintenance"]);

/**
 * The one HTTP call of the tick, run by a CHILD `node` so the gate -- which is synchronous -- does not wait for it: it is started before the first read and
 * collected after the last, by which time it is long finished. It leaves ONE file, written whole and renamed into place, carrying the token of the tick that
 * asked, so a reading an earlier tick left can never stand in for this tick's. It never throws past its own end: any failure is an `error` in the file.
 */
const GITHUB_STATUS_WORKER = `
const { writeFileSync, renameSync } = require("node:fs");
const [url, timeoutMs, file, token] = process.argv.slice(1);
const began = performance.now();
const answer = (reading) => {
  writeFileSync(file + ".part", JSON.stringify({ token, wallMs: Math.round(performance.now() - began), ...reading }));
  renameSync(file + ".part", file);
};
fetch(url, { signal: AbortSignal.timeout(Number(timeoutMs)) })
  .then((res) => res.text().then((body) => answer({ status: res.status, body })))
  .catch((err) => answer({ error: String((err && err.name) || err) }));
`;

export type GithubIncident = { state: "incident", name: string, id: string | null, components: { name: string, status: string }[], wallMs?: number } | { state: "clear", wallMs?: number } | { state: "unknown", why: string, wallMs?: number };

const sleepMs = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * START THE ONE STATUS CALL and return the means of collecting it. STARTING costs a process spawn and nothing else, so the tick's first read is not
 * delayed by it; `settle()` is called once the orders are decided and finds the answer already written. IT NEVER WAITS PAST THE BOUND: with no answer by
 * `timeoutMs` plus the worker's boot it returns `unknown`, and a worker that could not be started is `unknown` at once; its failed start leaves no file, which `settle` reads as unknown. The call's own wall comes back as
 * `wallMs` (the worker times itself), which `main` prints so the tick's cost can be read per call.
 *
 * @param options the call's settings
 * @param options.url the status page to ask
 * @param options.timeoutMs the bound on the call, in ms
 * @param options.file where the worker writes its answer
 * @param options.spawnWorker starts the child process, the real `spawn` unless a test hands another
 * @param options.nowMs the clock the bound is read against
 */
export function startGithubStatus({ url = GITHUB_STATUS_URL, timeoutMs = GITHUB_STATUS_TIMEOUT_MS, file = join(REVIEWER_STATE_DIR, GITHUB_STATUS_FILE),
  spawnWorker = spawn, nowMs = () => Date.now() }: { url?: string; timeoutMs?: number; file?: string; spawnWorker?: typeof spawn; nowMs?: () => number; } = {}): { settle: () => GithubIncident; } {
  const token = randomUUID();
  const began = nowMs();
  const failure = startWorker({ url, timeoutMs, file, token, spawnWorker });
  if (failure !== null) return { settle: () => ({ state: "unknown", why: `the worker could not start (${failure})` }) };
  return { settle: () => collectGithubStatus({ file, token, deadline: began + timeoutMs + GITHUB_STATUS_GRACE_MS, nowMs }) };
}

type StatusWorkerStart = { url: string; timeoutMs: number; file: string; token: string; spawnWorker: typeof spawn };

function startWorker(start: StatusWorkerStart): string | null {
  try {
    launchWorker(start);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

function launchWorker({ url, timeoutMs, file, token, spawnWorker }: StatusWorkerStart): void {
  mkdirSync(dirname(file), { recursive: true });
  const worker = spawnWorker(process.execPath, ["-e", GITHUB_STATUS_WORKER, url, String(timeoutMs), file, token], { stdio: "ignore" });
  worker.on("error", () => {});
  worker.unref();
}

function collectGithubStatus({ file, token, deadline, nowMs }: { file: string; token: string; deadline: number; nowMs: () => number; }): GithubIncident {
  for (;;) {
    const reading = readOwnAnswerOrWait({ file, token, deadline, nowMs });
    if (reading !== null) return reading;
  }
}

function readOwnAnswerOrWait({ file, token, deadline, nowMs }: { file: string; token: string; deadline: number; nowMs: () => number; }): GithubIncident | null {
  const envelope = readJsonOrNull(file);
  if (envelope?.token === token) return githubIncidentOf(envelope);
  if (nowMs() >= deadline) return { state: "unknown", why: "no answer within the bound" };
  sleepMs(GITHUB_STATUS_POLL_MS);
  return null;
}

/**
 * PURE. What the status page's answer says about the three components, as `incident`, `clear` or `unknown`. UNKNOWN IS NEVER A HOLD: a fetch that failed, a
 * non-200, a body that is not JSON, one that names none of the three components, or a component status the gate has not seen all leave the gate exactly as it
 * was. A KNOWN non-operational component outranks an unknown one beside it, because it is the one that says something.
 * @param envelope what the worker wrote
 */
export function githubIncidentOf(envelope: { status?: number; body?: string; error?: string; wallMs?: number; } | null | undefined): GithubIncident {
  const wallMs = typeof envelope?.wallMs === "number" ? envelope.wallMs : undefined;
  if (!envelope || typeof envelope !== "object") return unknownReading("no answer", wallMs);
  if (envelope.error) return unknownReading(`the fetch failed (${envelope.error})`, wallMs);
  if (envelope.status !== 200) return unknownReading(`HTTP ${envelope.status}`, wallMs);
  const summary = summaryOfBody(envelope.body);
  if (summary === undefined) return unknownReading("the body was not JSON", wallMs);
  return readingOfComponents(summary, wallMs);
}

function summaryOfBody(body: string | undefined) {
  try {
    return JSON.parse(String(body));
  } catch {
    return undefined;
  }
}

function readingOfComponents(summary: any, wallMs: number | undefined): GithubIncident {
  const components = Array.isArray(summary?.components) ? summary.components : [];
  const seen = INCIDENT_COMPONENTS.map((name) => components.find((c: any) => c?.name === name)).filter(Boolean);
  if (seen.length === 0) return unknownReading("none of the three components was named", wallMs);
  const down = seen.filter((c) => COMPONENT_STATUSES.includes(c.status) && c.status !== "operational");
  if (down.length > 0) return { state: "incident", ...incidentNamed(summary, down), components: down.map((c) => ({ name: c.name, status: c.status })), wallMs };
  const unrecognised = seen.filter((c) => !COMPONENT_STATUSES.includes(c.status));
  return unrecognised.length > 0 ? unknownReading(`${unrecognised[0].name} reported "${unrecognised[0].status}", a status the gate does not know`, wallMs) : { state: "clear", wallMs };
}

function unknownReading(why: string, wallMs: number | undefined): GithubIncident {
  return { state: "unknown", why, wallMs };
}

/**
 * The incident to NAME: the unresolved one that touches one of the three components, else the first, else the component's own words. Its `id` keys the
 * signal, so the same incident on the next tick is the same order.
 *
 * @param summary the status page's answer
 * @param down the components that are not operational
 */
function incidentNamed(summary: any, down: { name: string; status: string; }[]): { name: string; id: string | null; } {
  const incidents = Array.isArray(summary?.incidents) ? summary.incidents : [];
  const touching = incidents.find((i: any) => (i?.components ?? []).some((c: any) => INCIDENT_COMPONENTS.includes(c?.name))) ?? incidents[0];
  return { name: String(touching?.name ?? `${down[0].name} is ${down[0].status}`), id: touching?.id ? String(touching.id) : null };
}

/**
 * @param path the file to read
 * @returns the parsed file, or `null` when it is absent or not yet whole -- the caller asks again until its deadline
 */
function readJsonOrNull(path: string): any {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

const ACTIONS_JOB_URL = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/actions\/runs\/\d+\/job\/(\d+)/;

/**
 * A job that NEVER GOT A RUNNER: no steps and no runner, whatever its conclusion. A cancelled job that had steps ran.
 *
 * @param job the job as the Actions API gives it
 */
const neverStarted = (job: any) => job !== null && typeof job === "object" && job.steps === 0 && !job.runner_name;

const NOT_FAILING_JOB_CONCLUSIONS = Object.freeze(["success", "skipped", "neutral"]);

/**
 * The tick's end of it: collect the reading, say it on stderr (its wall is the cost of the call, per tick), hold what a runner outage holds, and return the
 * signal beside what remains. `required` is the primary's, so only a pull request of the primary's repository is read against it.
 *
 * @param status the status reading in progress, collected here
 * @param status.settle collects the reading
 * @param orders the tick's orders
 * @param facts the pull requests and the required checks
 * @param facts.prs the pull requests of every repository
 * @param facts.required the required checks of the primary repository, or `null`
 */
export function holdForIncidentNow(status: { settle: () => GithubIncident; }, orders: any[], facts: { prs: any[]; required: string[] | null; }) {
  const incident = status.settle();
  const wall = incident.wallMs === undefined ? "wall not read" : `${incident.wallMs} ms`;
  const { orders: runnerKept, held } = holdForGithubIncident(orders, incident, facts);
  const kept = sharedFailuresNow(runnerKept, facts.prs);
  if (incident.state === "unknown") process.stderr.write(`github-status: UNKNOWN (${incident.why}; ${wall}) -- nothing is held, the gate reads as it always did.\n`);
  else if (incident.state === "clear") process.stderr.write(`github-status: operational (call ${wall}).\n`);
  else process.stderr.write(`GITHUB INCIDENT: ${incident.name} (call ${wall}); holding ${held.length} runner-start order(s)${held.map((h) => ` ${h.subject}`).join("")}.\n`);
  return { orders: kept, held, suppressions: incidentSuppressions(held, orders), signal: githubIncidentOrder(incident, held) };
}

/**
 * `ci-failure-class.ts`'s `sharedFailureTick`, on this tick's open PRs. Never throws. A failure SHARED by open PRs is one incident row and no wake each; a merged fix refreshes them.
 * `run` and `nowMs` are parameters because a held order is released by a row's age and its closing, and neither can be driven without a clock.
 *
 * @param orders the tick's orders
 * @param prs the open pull requests
 * @param options the `gh` call and the clock
 * @param options.run the `gh` call, the real one unless a test hands another
 * @param options.nowMs the clock the age is read against
 */
export function sharedFailuresNow(orders: any[], prs: any[], { run = defaultRun, nowMs }: { run?: typeof defaultRun; nowMs?: number } = {}): any[] {
  return sharedFailureTick(orders, { prs: redPrsOf(prs), run, nowMs }).orders;
}

/**
 * The open PRs with a red Actions check, in the shape `ci-failure-class.ts` reads: `ref` is the order's own subject.
 *
 * @param prs the open pull requests
 */
function redPrsOf(prs: any[]): RedPr[] {
  return prs.map((pr) => ({
    ref: `pr-${subjectRef(pr.repoKey, pr.number)}`, repo: pr.repo ?? repoNow(), number: pr.number,
    checks: newestPerName(pr.statusCheckRollup ?? []).filter((c: any) => ["FAILURE", "TIMED_OUT"].includes(String(c.conclusion).toUpperCase()) && ACTIONS_JOB_URL.test(String(c.detailsUrl ?? "")))
      .map((c: any) => ({ name: String(c.name), detailsUrl: String(c.detailsUrl), completedAt: c.completedAt })),
  })).filter((pr) => pr.checks.length > 0);
}

/**
 * THE ONE SIGNAL, as an `org-health` order to `ceo` (no new order kind: an existing cause carries it), keyed on the incident so it is raised once and not once per held
 * row. It NAMES the incident and what is held and why, which is how a hold is never silent. `[]` unless the reading is an incident.
 *
 * @param incident the status reading
 * @param held the orders the incident held this tick
 */
export function githubIncidentOrder(incident: GithubIncident, held: { subject: string; session: string; why: string; }[]): { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; }[] {
  if (incident?.state !== "incident") return [];
  const key = incident.id ?? incident.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return [{
    session: "ceo",
    cause: "org-health",
    subject: "github-incident",
    discriminator: key,
    prompt: githubIncidentPrompt({ name: incident.name, components: incident.components, held }),
    causeKey: `ceo/org-health/github-incident/${key}`,
  }];
}

function githubIncidentPrompt({ name, components, held }: { name: string; components: { name: string; status: string }[]; held: { subject: string; session: string; why: string; }[] }): string {
  return `GITHUB REPORTS AN INCIDENT: "${name}" (${components.map((c) => `${c.name} ${c.status}`).join(", ")}; githubstatus.com). `
    + `This is the gate's one signal for it, raised once. WHILE IT STANDS the gate withholds the orders whose failure is a runner start -- a job cancelled with no steps and `
    + `no runner, a check queued past its bound, a merge-queue ejection whose jobs never got a runner -- so owners are not woken to re-run something that failed to START, `
    + `which also deepens GitHub's queue. A red that RAN and failed a test still goes out. ${held.length === 0 ? "Nothing is held this tick." : `HELD THIS TICK (${held.length}): `
    + held.map((h) => `${h.subject} (${h.session}: ${h.why})`).join("; ")}. IT CLEARS ITSELF: the first tick after GitHub reports Actions, API Requests and Git `
    + "Operations operational delivers each held order to its owner, with no label to lift. Nothing is asked of you unless the incident outlasts the day.";
}

/**
 * HOLD, DO NOT WAKE: while GitHub reports an incident, the `pr-checks-failing` orders -- a red, a hung check, a merge-queue ejection -- whose failure is a RUNNER START
 * are withheld, and everything else goes out unchanged. NOTHING IS WRITTEN: a held order is simply not printed, so the tick after the incident clears sees the same
 * PR in the same state and delivers the order whole, through the ledger as any new one. Each job is read once per tick, however many orders name it, and a URL that is not an Actions job has no steps to read. The reading that clears the hold is the next tick's own status read; no call,
 * label or file stands between. A red that RAN, an order the gate cannot classify, and every other cause are untouched, and so is every order when the reading is not `incident`.
 *
 * @param orders the tick's orders, the `pr-checks-failing` ones screened for a runner start
 * @param incident the status reading, which holds nothing unless it says `incident`
 * @param facts the pull requests and the reads the screen is made with
 * @param facts.prs `prs` of every repository, to find the pull request an order names
 * @param facts.required the required checks, when the caller has them
 * @param facts.run the `gh` call, the real one unless a test hands it another
 * @param facts.nowMs the clock the screen is read against
 */
export function holdForGithubIncident(orders: any[], incident: GithubIncident, { prs, required = null, run = defaultRun, nowMs = Date.now() }: { prs: any[]; required?: string[] | null; run?: (args: string[]) => string; nowMs?: number; }): { orders: any[]; held: { subject: string; session: string; why: string; }[]; } {
  if (incident?.state !== "incident") return { orders, held: [] };
  const byRef = new Map(prs.map((pr) => [`pr-${subjectRef(pr.repoKey, pr.number)}`, pr]));
  const job = actionsJobReader(run);
  const ejectionRuns = (repo: string) => orNull(() => rows().mergeGroupRunsOf({ repo, withConclusion: false, run }));
  const jobsOfRun = (repo: string, runId: number) => orNull(() => rows().jobsOfMergeGroupRun({ repo, runId, run }));
  const reads = { job, ejectionRuns, jobsOfRun };
  const held: { subject: string; session: string; why: string; }[] = [];
  const kept = orders.filter((order) => keepUnlessRunnerStart(order, { byRef, required, nowMs, reads, held }));
  return { orders: kept, held };
}

function keepUnlessRunnerStart(order: { cause: string; subject: string; session: string; }, { byRef, required, nowMs, reads, held }: { byRef: Map<string, { repo?: string; }>; required: string[] | null; nowMs: number; reads: Pick<Parameters<typeof runnerStartOf>[2], "job" | "ejectionRuns" | "jobsOfRun">; held: { subject: string; session: string; why: string; }[]; }): boolean {
  const pr = order.cause === "pr-checks-failing" ? byRef.get(order.subject) : undefined;
  const why = pr === undefined ? null : runnerStartOf(order, pr, { required: pr.repo === undefined ? required : null, nowMs, ...reads });
  if (why !== null) held.push({ subject: order.subject, session: order.session, why });
  return why === null;
}

function actionsJobReader(run: (args: string[]) => string) {
  const jobs: Map<string, any> = new Map();
  return (url: unknown) => {
    const found = ACTIONS_JOB_URL.exec(String(url ?? ""));
    if (found === null) return null;
    if (!jobs.has(found[0])) jobs.set(found[0], orNull(() => rows().actionsJobOf({ repo: found[1], jobId: found[2], run })));
    return jobs.get(found[0]);
  };
}

/**
 * @param read the call to make
 * @returns what `read` answered, or `null` when GitHub refused or said something that is not JSON: UNCLASSIFIED, which is never held
 */
function orNull<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

/**
 * PURE (given `run`). WHY AN ORDER IS A RUNNER-START FAILURE, or `null` for "it is not one, or the gate cannot tell". The three kinds of the row, all filed under
 * `pr-checks-failing`, are told apart by the discriminator they already carry: `hung-check` and `ejected` name themselves, and what is left is a settled red.
 *  - red:      EVERY red blocking check is an Actions job that never got a runner (one that RAN and failed sends the order, whatever sits beside it).
 *  - hung:     the check the order names is QUEUED, so it never started; an IN_PROGRESS one ran and hangs, which is its owner's.
 *  - ejected:  the `merge_group` run behind the ejection failed ONLY in jobs that never got a runner.
 * Each read that is refused, or a check with no job to read, is `null`: THE ORDER GOES OUT.
 *
 * @param order the `pr-checks-failing` order
 * @param pr the pull request the order names
 * @param reads the reads the test is made with
 * @param reads.required the required checks, or `null`
 * @param reads.nowMs the clock the bound is read against
 * @param reads.job the Actions job behind a check's details URL
 * @param reads.ejectionRuns the merge-queue runs of a repository
 * @param reads.jobsOfRun the jobs of one merge-queue run
 */
function runnerStartOf(order: any, pr: any, reads: { required: string[] | null; nowMs: number; job: (url: unknown) => any; ejectionRuns: (repo: string) => any[] | null; jobsOfRun: (repo: string, runId: number) => any[] | null; }): string | null {
  if (order.discriminator === "ejected") return ejectionNeverStarted(order, pr, reads);
  if (order.discriminator === "hung-check") return queuedPastItsBound(pr, reads);
  const red = blockingChecks(newestPerName(pr.statusCheckRollup ?? []), reads.required).filter((c) => checksSettledGreen([c]) === false);
  if (red.length === 0 || !red.every((c) => neverStarted(reads.job(c.detailsUrl)))) return null;
  return `${red.map((c) => `\`${c.name}\``).join(", ")}: no step ran and no runner was assigned`;
}

function queuedPastItsBound(pr: any, { required, nowMs }: { required: string[] | null; nowMs: number; }): string | null {
  const hung = hungCheckOf(pr, required, nowMs);
  const named: any = hung && newestPerName(pr.statusCheckRollup ?? []).find((c: any) => String(c.name) === hung.name);
  return hung && String(named?.status).toUpperCase() === "QUEUED" ? `\`${hung.name}\` has been QUEUED ${hung.runningMinutes} minutes with no runner` : null;
}

/**
 * The ejection's `merge_group` run is found by its branch as `readEjectionRun` finds it, but by ANY conclusion and not `failure` only, and its jobs are read for
 *
 * @param order the `pr-checks-failing` order
 * @param pr the pull request the order names
 * @param reads the reads the test is made with
 * @param reads.ejectionRuns the queue's runs of a repository
 * @param reads.jobsOfRun the jobs of one queue run
 */
function ejectionNeverStarted(order: any, pr: any, { ejectionRuns, jobsOfRun }: { ejectionRuns: (repo: string) => any[] | null; jobsOfRun: (repo: string, runId: number) => any[] | null; }): string | null {
  const removedAt = /\/ejected\/(.+)$/.exec(String(order.causeKey))?.[1];
  const repo = pr.repo ?? repoNow();
  const runs = removedAt === undefined ? null : ejectionRuns(repo);
  const ejected = (Array.isArray(runs) ? runs : []).filter((r) => String(r.head_branch).includes(`/pr-${pr.number}-`) && String(r.created_at) <= String(removedAt))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  const jobs = ejected === undefined ? null : jobsOfRun(repo, ejected.id);
  const failing = (Array.isArray(jobs) ? jobs : []).filter((j) => !NOT_FAILING_JOB_CONCLUSIONS.includes(String(j.conclusion)));
  return failing.length > 0 && failing.every(neverStarted) ? `the queue's run ${ejected.id} failed only in jobs that never got a runner` : null;
}

/**
 * THE RUNNER-OUTAGE HOLD, AS THE SUPPRESSION IT IS. `holdForGithubIncident` keeps a red PR's order from its owner while GitHub reports an incident and the failure is a runner that never started;
 * the canary's expiry hands that order back after `suppressionMinutes` (15), because an outage that outlasts the hold must not leave a PR unowned. No row can be "working" a GitHub incident, so none excuses it.
 *
 * @param held the orders the incident held, with the reason for each
 * @param orders the tick's orders, to find the order each hold keeps
 */
export function incidentSuppressions(held: { subject: string; session: string; why: string; }[], orders: any[]): Suppression[] {
  return held.map((entry) => {
    const order = orders.find((candidate) => candidate.session === entry.session && candidate.subject === entry.subject && candidate.cause === "pr-checks-failing") ?? null;
    return { key: String(order?.causeKey ?? `${entry.session}/${entry.subject}`), kind: "hold", holder: entry.session, reason: `GitHub reports an incident and the failure is a runner that never started (${entry.why})`, order, claimedRow: null };
  });
}

/**
 * The account's authoring calls (`pr create`, `pr merge`, `pr review` sent as the account, not an app) in the three `gh` ledgers: the workers',
 * the managers', and the reviewer's, for the roles `host.json` declares `github-apps` only (a `user-accounts` role's account is its own, not a fallback). A ledger that
 * does not exist has no calls; one that exists and cannot be read makes the reading `null` (unread), never a zero.
 *
 * @param options the host, the reviewer's directory and the file reader
 * @param options.host the host config that declares the roles
 * @param options.reviewerDir the reviewer's `gh` config directory
 * @param options.read the file reader, the real one unless a test hands another
 */
export function authorFallbackTimes({ host = homeHostConfig(), reviewerDir = REVIEWER_GH_CONFIG_DIR, read = readFileSync }: { host?: HostConfig; reviewerDir?: string; read?: typeof readFileSync; } = {}): number[] | null {
  const files: { home: GithubRole; path: string; }[] = [
    { home: "workers", path: join(host.gh.workers, "gh", "gh-calls.tsv") },
    { home: "managers", path: join(host.gh.leads, "gh", "gh-calls.tsv") },
    { home: "reviewer", path: join(reviewerDir, "gh-calls.tsv") },
  ];
  const ledgers = authorLedgersOf(files, read);
  if (ledgers === null) return null;
  const declared = GITHUB_ROLES.filter((role) => roleIdentity(host, role).mode === "github-apps");
  return accountAuthoringTimes(ledgers, declared);
}

function authorLedgersOf(files: { home: GithubRole; path: string; }[], read: typeof readFileSync): AuthorLedger[] | null {
  const ledgers: AuthorLedger[] = [];
  for (const { home, path } of files) {
    const unreadable = noteLedger({ home, path, read, ledgers });
    if (unreadable) return null;
  }
  return ledgers;
}

function noteLedger({ home, path, read, ledgers }: { home: GithubRole; path: string; read: typeof readFileSync; ledgers: AuthorLedger[]; }): boolean {
  try {
    ledgers.push({ home, lines: String(read(path, "utf8")).split("\n") });
    return false;
  } catch (cause) {
    return (cause as { code?: string }).code !== "ENOENT";
  }
}

/**
 * The machinery canary's one call in the tick: sample the standard signals, watch every flag turned on in the last hour, file the incident of a revert, and hand back what a suppression has
 * kept from its holder for 15 minutes. `org-health.ts`'s `machineryCanaryTick` is the logic; this is the facts it is given and the incident it files (`incident` label, as the fleet-build one is).
 * Reads no new GitHub list: the signals are the lists this tick already read, the local failure ledger and the waker's own file. Never throws.
 *
 * @param input the facts the canary is given, and the clock, state directory, `gh` call and I/O it runs with
 * @param input.unread the names of the reads that failed this tick; `null` is not read
 * @param input.unarmed the pull requests not armed for auto-merge, as numbers or counted facts; `null` is not read
 * @param input.releaseRuns the release runs the sweep read, or `null`
 * @param input.suppressions the holds in force this tick, from `incidentSuppressions`
 * @param input.stranded the numbers of pull requests an ejection that was not their own left out of the queue: approved and unqueued too
 * @param input.ownerless the numbers of pull requests with no owner; `null` is not read
 * @param input.authorFallbacks the times of the account's authoring calls, from `authorFallbackTimes`; `null` is not read
 * @param input.ejectedNetwork the pull requests ejected from the queue; `null` is not read
 * @param input.conflictingIdle the conflicting pull requests whose owner is idle this tick (`conflictingIdlePrs`); `null` is not read
 * @param input.verdictUndelivered the times the verdicts an outside reviewer wrote that have not reached their pull request (`verdictUndeliveredNow`, read by the gate); `null` is not read
 * @param input.sessionPrOutside the numbers of the same-repository pull requests with a `session:` label classed OUTSIDE this tick (`sessionPrOutsideNow`); `null` is not read
 * @param input.boardTruthOffers the board offers the tick made (`boardTruthOfferCount`); `null` is not read
 * @param input.now the clock, in ms
 * @param input.dir the state directory
 * @param input.run the `gh` call, the real one unless a test hands another
 * @param input.io the canary's I/O, the real one unless a test hands another
 */
export function machineryCanaryNow({ unread, unarmed, releaseRuns, suppressions, stranded = [], ownerless, authorFallbacks, ejectedNetwork, conflictingIdle = null, verdictUndelivered = null, sessionPrOutside = null, boardTruthOffers = null, now = Date.now(), dir = REVIEWER_STATE_DIR, run = defaultRun, io }: {
  unread: string[] | null; unarmed: number[] | UnarmedFacts | null; releaseRuns: ReleaseRuns | null; suppressions?: Suppression[]; stranded?: number[]; ownerless?: number[] | null; authorFallbacks?: number[] | null; ejectedNetwork?: number[] | null;
  conflictingIdle?: number[] | null;
  verdictUndelivered?: number[] | null;
  sessionPrOutside?: number[] | null;
  boardTruthOffers?: number | null; now?: number; dir?: string; run?: typeof defaultRun; io?: CanaryIo;
}): any[] {
  const options = canaryOptionsSayingProblem();
  const numbers = unarmedAndStranded(unarmed, stranded);
  return machineryCanaryTick({ now, dir, options, suppressed: suppressions, io: io ?? realCanaryIo({ fileIncident: incidentFilerOf(run) }),
    facts: { claimRefusals: readClaimRefusals(), unread, deferredWakes: deferredWakeCount(dir), unarmed: numbers, releaseRuns, ownerless: ownerless ?? null, authorFallbacks: authorFallbacks ?? null, ejectedNetwork: ejectedNetwork ?? null, verdictUndelivered, conflictingIdle, sessionPrOutside, boardTruthOffers } });
}

function canaryOptionsSayingProblem() {
  const { options, problem } = readCanaryOptions();
  if (problem !== null) process.stderr.write(`machinery-canary: ${problem}; the defaults stand.\n`);
  return options;
}

function unarmedAndStranded(unarmed: number[] | UnarmedFacts | null, stranded: number[]): number[] | null {
  const unarmedNumbers = unarmedNumberOf(unarmed);
  return unarmedNumbers === null ? null : [...unarmedNumbers, ...stranded];
}

function incidentFilerOf(run: typeof defaultRun) {
  return (title: string, body: string) => rows().fileLabelledRow({ title, label: "incident", body, run });
}

/**
 * The unarmed numbers: the gate's bare list or the counted facts, either way as numbers; `null` stays `null`.
 * @param unarmed the gate's bare list, the counted facts, or null
 * @returns the numbers, or null
 */
function unarmedNumberOf(unarmed: number[] | UnarmedFacts | null): number[] | null {
  if (unarmed === null) return null;
  return Array.isArray(unarmed) ? unarmed : unarmed.numbers;
}

/**
 * The deferred wakes the waker left in `wake-deferred` (`<causeKey>\t<first deferred, ms>` a line); `null` is a file that is not there, which is not "none deferred". An unreadable file reads as `null` as well.
 *
 * @param dir the state directory the waker writes to
 * @param read the file reader, the real one unless a test hands another
 */
export function deferredWakeCount(dir: string, read: (path: string) => string = (path) => readFileSync(path, "utf8")): number | null {
  try {
    return read(`${dir}/wake-deferred`).split("\n").filter((line) => line.trim() !== "").length;
  } catch {
    return null;
  }
}
