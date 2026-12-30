/**
 * The `gh api` calls a trace run makes: the call budget, the pace between calls, the rate-limit floor, the retries of a server failure, and the rate-limit reading of each reply.
 */
import { isShaped } from "../../lib/shaped.ts";
import { rows } from "../../plugins/rows.ts";
import { MS_PER_SECOND } from "../trace-time.ts";
import { conditionalReader } from "./conditional-github-reads.ts";
import type { Ask } from "./conditional-github-reads.types.ts";
import type { AskOptions, BudgetCall, BudgetedGh, BudgetedGhCounters, BudgetedOptions, BudgetLineInput, BudgetState, FailedCall, GithubSummaryInput, KeepRate, MeteredGh, MeteredOptions, RateReading, ReplyOptions, RetryAttempt } from "./github-budget.types.ts";
import { countingGh } from "./github-events.ts";

export const GH_MAX_BUFFER = 64 * 1024 * 1024;

export const BUDGET_SPENT = "GH_CALLS_SPENT";

/**
 * A third of the REST pool an hour: the pool is the whole org's, and a second run continues where this one stopped.
 */
export const DEFAULT_GITHUB_CALLS = 1500;
/**
 * `X-Ratelimit-Resource` of every endpoint this reads; a reply from any other pool (`search`) is a read that must not be here.
 * The search API allows 30 calls a minute per user, so GitHub is read only on the REST pool.
 */
const REST_POOL = "core";
/**
 * The gap between two calls: at most 240 a minute, whatever the budget, and far under the 900 points a minute GitHub allows a REST client.
 */
export const PACE_GAP_MS = 250;
/**
 * A server that failed this call may answer the next; a 4xx (404, 403, 422) is an answer and is never asked again.
 */
const RETRYABLE_STATUSES = new Set([500, 502, 503, 504]);
/**
 * Tries of one call, the first included, before the run stops: a 500 has answered a try made 200 seconds later.
 */
const GH_ATTEMPTS = 3;
const RETRY_PAUSE_MS = 2000;
/**
 * The X-Ratelimit-Remaining this run leaves alone: a tenth of the 5,000 an hour that the org's own sessions draw on too.
 */
export const RATE_FLOOR = 500;

/**
 * The reads that send the validator they were last given, because their ETag was MEASURED to hold (2026-10-08, #4097): a row's or pull request's own record and a head's check-runs. The timeline is
 * left out on purpose (its body embeds the source issue of every cross-reference, and those moved within 15 seconds on a row nothing had touched), and so are the lists (a paged list's ETag
 * changed within 120 seconds, #4077). Only a call of ONE argument can be one of these: a list carries `-X GET` and its parameters as further arguments.
 */
const VALIDATED_READS = [/^repos\/[^/]+\/[^/]+\/(?:issues|pulls)\/\d+$/, /^repos\/[^/]+\/[^/]+\/commits\/[0-9a-f]+\/check-runs\?/];
const NOT_MODIFIED = /^HTTP\/\S+\s+304\b/;

const pauseMs = (ms: number) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)), 0, 0, ms);

const spent = (message: string, reason: "budget" | "floor" | "failure") => Object.assign(new Error(message), { code: BUDGET_SPENT, reason });

export const isSpent = (error: unknown) => isShaped<FailedCall>(error) && error.code === BUDGET_SPENT;

const STOP_LABEL: Record<string, string> = { floor: "FLOOR", budget: "BUDGET", failure: "GITHUB ERROR" };

export function ghApi(commandArguments: string[]): unknown {
  return JSON.parse(runGhApi(commandArguments));
}

function runGhApi(commandArguments: string[]) {
  return rows().apiTextOf({ args: commandArguments, run: rows().runnerWith({ maxBuffer: GH_MAX_BUFFER, echo: false }) });
}

/**
 * `gh api` that also remembers the rate-limit headers of the last reply (`.rate`) and of the first (`.first`), so a run can pace itself, stop at a floor, and say what it spent.
 * A read in VALIDATED_READS sends the ETag it was last given (`held`, the kept validators: see `publish.ts`) and answers a 304 from the body kept with it, which costs no point of the pool. THE `-H` COMES
 * FIRST on that call because the `gh` ledger keeps the first two words of a command (`api -H`), which is how the conditional reads are counted apart from the others (`api -i`). `validators.unchanged(path)` says
 * whether this run got a 304 for it; `validators.forget(path)` drops a validator whose subject was not read to the end, so the next run asks for it whole.
 * `run` is a parameter so a test can hand it a fixture.
 * @param options the kept validators, the clock and the runner
 * @param options.held the validators kept from the last run
 * @param options.now the time of the run
 * @param options.run the function that runs gh api and returns its text
 */
export function meteredGhApi({ held = new Map(), now = Date.now(), run = runGhApiAnswering }: MeteredOptions = {}): MeteredGh {
  const answered304: Set<string> = new Set();
  const keep: KeepRate = (rate) => {
    metered.rate = rate;
    metered.first ??= rate;
  };
  const reader = conditionalReader({ held, ask: askConditionally({ run, answered304, keep }), now });
  const metered = Object.assign((commandArguments: string[]) => replyOf(commandArguments, { reader, run, keep }), { rate: undefined as RateReading | undefined, first: undefined as RateReading | undefined, validators: { unchanged: (path: string) => answered304.has(path), forget: (path: string) => { held.delete(path); } } });
  return metered;
}

/**
 * The answer to one `gh api` call: a validated read goes through the kept validators, any other is read whole.
 * @param commandArguments the gh api arguments
 * @param reply the reader of validated reads, the runner, and the keeper of the rate reading
 * @param reply.reader the conditional reader
 * @param reply.run the function that runs gh api and returns its text
 * @param reply.keep the function that keeps the rate reading of a reply
 */
function replyOf(commandArguments: string[], { reader, run, keep }: ReplyOptions) {
  if (commandArguments.length === 1 && VALIDATED_READS.some((pattern) => pattern.test(commandArguments[0]))) return reader.read(commandArguments[0], (body) => body);
  const { rate, body } = splitHttp(run(["-i", ...commandArguments]));
  keep(rate);
  return JSON.parse(body);
}

function askConditionally({ run, answered304, keep }: AskOptions): Ask {
  return (path, etag) => {
    const text = run([...(etag === null ? [] : ["-H", `If-None-Match: ${etag}`]), "-i", path]);
    const { rate, body } = splitHttp(text);
    keep(rate);
    if (NOT_MODIFIED.test(text)) {
      answered304.add(path);
      return { status: 304, etag, body: null };
    }
    return { status: 200, etag: /^etag:\s*(.+?)\s*$/im.exec(text.split(/\r?\n\r?\n/, 1)[0])?.[1] ?? null, body: JSON.parse(body) };
  };
}

/**
 * `gh api`, whose exit code is 1 on a 304 as on a failure: the status line is what says which, so a 304 comes back as text and any other failure is thrown as it came.
 * @param commandArguments the gh api arguments
 */
function runGhApiAnswering(commandArguments: string[]) {
  try {
    return runGhApi(commandArguments);
  } catch (error) {
    if (!NOT_MODIFIED.test(String((error as FailedCall).stdout ?? ""))) throw error;
    return String((error as FailedCall).stdout);
  }
}

/**
 * The rate-limit headers of a `gh api -i` reply and its body. A pool's `Remaining` is read off a REAL call, never off `rate_limit`, which has reported a full pool during an outage.
 * @param text the reply, headers first
 */
export function splitHttp(text: string) {
  const [head, ...rest] = text.split(/\r?\n\r?\n/);
  const header = (name: string) => new RegExp(String.raw`^${name}:\s*(.+?)\s*$`, "im").exec(head)?.[1];
  const remaining = Number(header("x-ratelimit-remaining"));
  return { rate: Number.isNaN(remaining) ? undefined : { remaining, resource: header("x-ratelimit-resource") ?? null }, body: rest.join("\n\n") };
}

/**
 * `gh` that makes at most `budget` calls and counts every one (a failed call is still a call). The (budget+1)th THROWS, before it is made, with `code: GH_CALLS_SPENT`: the budget is
 * checked per CALL, because one pull request costs several (the issue, each page of its timeline, a check-runs list per head), so a check per pull request can be overshot by all of them.
 * It PACES: a call waits until `gapMs` have passed since the last one ended. It stops at a FLOOR: when the reply last read carried an `X-Ratelimit-Remaining` under `floor`, the next call
 * throws the same code with `reason: "floor"`, before it is made. And it refuses a reply whose pool is not `core`, one that names no pool included (the search API's 30 a minute is the limit this exists to keep off).
 * A 5xx reply (RETRYABLE_STATUSES) is tried again after a pause, up to GH_ATTEMPTS in all, and EVERY try is a counted, paced and floor-checked call; the last failure throws the same code with
 * `reason: "failure"` and the url and status in its message, so a reader stops there as it stops at the budget and what was read before it is kept. Any other failure is thrown as it came.
 * `.stopped` says which of the three stops ended the run, or `null`.
 * A header that is absent is no reading, which is not a reading of zero.
 * @param options the reader of the run and its limits
 * @param options.gh the reader of a call's reply and rate headers
 * @param options.budget the most calls to make
 * @param options.floor the X-Ratelimit-Remaining under which the run stops
 * @param options.gapMs the least time between two calls
 * @param options.pause the function that waits a number of milliseconds
 * @param options.clock the function that gives the time in milliseconds
 */
export function budgetedGh({ gh, budget, floor = 0, gapMs = 0, pause = pauseMs, clock = Date.now }: BudgetedOptions): BudgetedGh {
  const counted = countingGh(gh);
  const state: BudgetState = { lastEnd: null, stopped: null };
  const call: BudgetCall = { gh, counted, state, limits: { budget, floor, gapMs, pause, clock } };
  const bounded = (commandArguments: string[]) => replyFrom(commandArguments, call);
  return Object.defineProperties(bounded, { calls: { get: () => counted.calls }, stopped: { get: () => state.stopped } }) as typeof bounded & BudgetedGhCounters;
}

function replyFrom(commandArguments: string[], call: BudgetCall) {
  const reply = replyAfterRetries(commandArguments, call);
  requireRestPool(call.gh.rate?.resource ?? null, commandArguments);
  return reply;
}

function replyAfterRetries(commandArguments: string[], call: BudgetCall) {
  let reply: unknown;
  for (let tried = 1; reply === undefined; tried += 1) {
    try {
      reply = attemptCall(commandArguments, call);
    } catch (error) {
      pauseForRetry(error, { commandArguments, tried, call });
    }
  }
  return reply;
}

function attemptCall(commandArguments: string[], call: BudgetCall) {
  const { counted, gh, state, limits } = call;
  if (counted.calls >= limits.budget) throw stopWith(state, `--calls ${limits.budget} is spent`, "budget");
  const left = gh.rate?.remaining;
  if (left !== undefined && left < limits.floor) throw stopWith(state, `X-Ratelimit-Remaining is ${left}, under the floor of ${limits.floor}`, "floor");
  const lastEnd = state.lastEnd;
  if (lastEnd !== null && limits.clock() - lastEnd < limits.gapMs) limits.pause(limits.gapMs - (limits.clock() - lastEnd));
  return countedAndTimed(commandArguments, call);
}

function countedAndTimed(commandArguments: string[], { counted, state, limits }: BudgetCall) {
  try {
    return counted(commandArguments);
  } finally {
    Object.assign(state, { lastEnd: limits.clock() });
  }
}

function pauseForRetry(error: unknown, { commandArguments, tried, call }: RetryAttempt) {
  const status = httpStatusOf(error);
  if (status === null || !RETRYABLE_STATUSES.has(status)) throw error;
  if (tried >= GH_ATTEMPTS) throw stopWith(call.state, `stopped at gh api ${commandArguments.join(" ")}: HTTP ${status} after ${tried} attempts`, "failure");
  call.limits.pause(RETRY_PAUSE_MS * tried);
}

function requireRestPool(pool: string | null, commandArguments: string[]) {
  if (pool !== REST_POOL) throw new Error(`a reply came from ${pool === null ? "no named pool (X-Ratelimit-Resource is absent)" : `the "${pool}" pool`}, not "${REST_POOL}": ${commandArguments.join(" ")} must not be read by this report, because a pool that is not named cannot be known not to be the search API (30 calls a minute per user)`);
}

function stopWith(state: BudgetState, message: string, reason: "budget" | "floor" | "failure") {
  Object.assign(state, { stopped: { reason, message } });
  return spent(message, reason);
}

/**
 * The HTTP status a failed `gh api` call reports, or `null` when its error names none (a missing binary, a malformed reply). `gh` says it on stderr as `(HTTP 500)`, and with `-i` the reply
 * on stdout opens with `HTTP/2.0 500`.
 * @param error the error a failed gh api call threw
 */
export function httpStatusOf(error: unknown): number | null {
  const failure: FailedCall = isShaped<FailedCall>(error) ? error : {};
  const named = /\bHTTP(?:\/[\d.]+)? (\d{3})\b/.exec(`${failure.stderr ?? ""}\n${failure.message ?? ""}\n${String(failure.stdout ?? "").split("\n", 1)[0]}`);
  return named === null ? null : Number(named[1]);
}

/**
 * What a run says BEFORE its first call: the most it may spend, the pool it spends, how it paces itself and where it stops. Said first so that a person who started it knows what it will cost
 * without waiting for the end, which is where this used to be said.
 * @param limits the budget and the pacing of a run
 * @param limits.budget the most gh api calls to make
 * @param limits.floor the X-Ratelimit-Remaining under which the run stops
 * @param limits.gapMs the least milliseconds between two calls
 */
export function budgetLine({ budget, floor = RATE_FLOOR, gapMs = PACE_GAP_MS }: BudgetLineInput) {
  const longest = Math.ceil((budget * gapMs) / MS_PER_SECOND);
  return `GitHub budget: at most ${budget} gh api calls, all on the REST "${REST_POOL}" pool (X-Ratelimit-Resource, checked on every reply; the search API is never called), at least ${gapMs} ms apart (${longest} s if all are spent), and it stops, saying so, when X-Ratelimit-Remaining falls under ${floor}`;
}

/**
 * What the GitHub reading cost and how it ended, for the footer. A stop is NAMED, because a run that stopped at the floor has not read the weeks it left PARTIAL.
 * `github.named`, when the run read the subjects the wakes name (`githubEventsOfNamed`), adds how many of them it did not reach and which it could not read: their repeats stay `unexplained`.
 * @param summary the GitHub reading and its budget
 * @param summary.github what the reading made, read and stopped at: its REST calls, the events read and added, the rate-limit readings at the first and last reply, the stop that ended it, and the subjects the wakes name that it did not reach or could not read
 * @param summary.budget the most calls the reading could make
 * @param summary.unread how many rows were not read
 */
export function githubSummary({ github, budget, unread }: GithubSummaryInput) {
  const { first = "unread", last = "unread" } = github.remaining;
  const stop = github.stopped ? `; STOPPED AT THE ${STOP_LABEL[github.stopped.reason] ?? github.stopped.reason.toUpperCase()}: ${github.stopped.message}` : "";
  const { named } = github;
  const wakes = named ? `; subjects the wakes name, not yet read: ${named.unread}${named.failed.map(({ subject, message }) => `; could not read ${subject}: ${message}`).join("")}` : "";
  return `GitHub: ${github.calls} REST calls (gh api, pool ${REST_POOL}, budget ${budget}); X-Ratelimit-Remaining ${first} at the first reply, ${last} at the last; ${github.read} events read, ${github.added} new to the store; rows whose GitHub events are not yet read: ${unread}${wakes}${stop}`;
}
