import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { REVIEWER_STATE_DIR } from "../vocabulary.ts";
import { GITHUB_STATUS_URL } from "../github-status-url.ts";

/**
 * The gate's call to GitHub's status page, made once a tick, and the reading of its answer: whether the three components the runner gate depends on are down, clear or unknown.
 */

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

type StatusComponent = { name: string; status: string };
type StatusIncident = { name?: string; id?: string; components?: { name: string }[] };
type StatusSummary = { components?: StatusComponent[]; incidents?: StatusIncident[] };

function readingOfComponents(summary: StatusSummary | null | undefined, wallMs: number | undefined): GithubIncident {
  const components: StatusComponent[] = Array.isArray(summary?.components) ? summary?.components : [];
  const seen = INCIDENT_COMPONENTS.map((name) => components.find((c) => c?.name === name)).filter((c): c is StatusComponent => c !== undefined);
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
function incidentNamed(summary: StatusSummary | null | undefined, down: { name: string; status: string; }[]): { name: string; id: string | null; } {
  const incidents: StatusIncident[] = Array.isArray(summary?.incidents) ? summary?.incidents : [];
  const touching = incidents.find((i) => (i?.components ?? []).some((c) => INCIDENT_COMPONENTS.includes(c?.name))) ?? incidents[0];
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
